import { canManageMember } from '../../config/permissions.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { AuditService } from '../audit/index.js';
import { createConversationRequeue, type InactivityPort } from '../conversations/index.js';
import type {
  AssignableRole,
  MemberActor,
  MemberListResponse,
  MemberRecord,
  MemberResponse,
  OwnMembershipResponse,
} from './members.model.js';
import { membersMessages } from './members.messages.js';
import {
  deleteMember,
  findMember,
  listMembers,
  updateMemberRole,
  updateOwnDisplayName,
} from './members.repository.js';

export interface MembersServiceDeps {
  db: Database;
  clock: Clock;
  audit: AuditService;
  realtime?: RealtimeHub;
  inactivity?: Pick<InactivityPort, 'poke'>;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const ownerRequired = () => new AppError(403, 'OWNER_REQUIRED', membersMessages.OWNER_REQUIRED);

const toResponse = (member: MemberRecord): MemberResponse => ({
  id: member.id,
  userId: member.userId,
  name: member.name,
  email: member.email,
  role: member.role,
  joinedAt: member.createdAt.toISOString(),
});

const assertCanManage = (actor: MemberActor, target: MemberRecord): void => {
  if (target.role === 'owner') throw ownerRequired();
  if (target.id === actor.membershipId || !canManageMember(actor.role, target.role)) {
    throw new AppError(403, 'FORBIDDEN', messages.FORBIDDEN);
  }
};

export const createMembersService = ({
  db,
  clock,
  audit,
  realtime = noopRealtimeHub,
  inactivity,
}: MembersServiceDeps) => {
  const requeue = createConversationRequeue({
    db,
    clock,
    realtime,
    ...(inactivity ? { inactivity } : {}),
  });

  const list = async (organizationId: string): Promise<MemberListResponse> => ({
    items: (await listMembers(db, organizationId)).map(toResponse),
  });

  const changeRole = async (
    actor: MemberActor,
    memberId: string,
    role: AssignableRole,
  ): Promise<MemberResponse> =>
    db.transaction(async (tx) => {
      const target = await findMember(tx, actor.organizationId, memberId);
      if (!target) throw notFound();
      assertCanManage(actor, target);
      if (target.role === role) return toResponse(target);
      if (!(await updateMemberRole(tx, actor.organizationId, memberId, role, clock()))) {
        throw notFound();
      }
      await audit.record(tx, {
        organizationId: actor.organizationId,
        type: 'member.role_changed',
        actorUserId: actor.userId,
        targetType: 'member',
        targetId: memberId,
        metadata: { userId: target.userId, from: target.role, to: role },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return toResponse({ ...target, role });
    });

  const remove = async (actor: MemberActor, memberId: string): Promise<void> => {
    const { removedUserId, requeued } = await db.transaction(async (tx) => {
      const target = await findMember(tx, actor.organizationId, memberId);
      if (!target) throw notFound();
      assertCanManage(actor, target);
      const released = await requeue.requeueAssigned(tx, {
        organizationId: actor.organizationId,
        membershipId: memberId,
        key: 'requeued_member_removed',
      });
      if (!(await deleteMember(tx, actor.organizationId, memberId))) throw notFound();
      await audit.record(tx, {
        organizationId: actor.organizationId,
        type: 'member.removed',
        actorUserId: actor.userId,
        targetType: 'member',
        targetId: memberId,
        metadata: { userId: target.userId, role: target.role },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return { removedUserId: target.userId, requeued: released };
    });
    await requeue.publish(requeued);
    realtime.detachMember(removedUserId, actor.organizationId);
  };

  const leave = async (actor: MemberActor): Promise<void> => {
    if (actor.role === 'owner') throw ownerRequired();
    const requeued = await db.transaction(async (tx) => {
      const released = await requeue.requeueAssigned(tx, {
        organizationId: actor.organizationId,
        membershipId: actor.membershipId,
        key: 'requeued_member_removed',
      });
      if (!(await deleteMember(tx, actor.organizationId, actor.membershipId))) throw notFound();
      await audit.record(tx, {
        organizationId: actor.organizationId,
        type: 'member.left',
        actorUserId: actor.userId,
        targetType: 'member',
        targetId: actor.membershipId,
        metadata: { role: actor.role },
        ...(actor.ip ? { ip: actor.ip } : {}),
      });
      return released;
    });
    await requeue.publish(requeued);
    realtime.detachMember(actor.userId, actor.organizationId);
  };

  const renameSelf = async (
    actor: MemberActor,
    displayName: string | null,
  ): Promise<OwnMembershipResponse> => {
    const effective = await updateOwnDisplayName(
      db,
      actor.organizationId,
      actor.membershipId,
      displayName,
      clock(),
    );
    if (effective === undefined) throw notFound();
    return { membershipId: actor.membershipId, displayName: effective };
  };

  return { list, changeRole, remove, leave, renameSelf };
};

export type MembersService = ReturnType<typeof createMembersService>;
