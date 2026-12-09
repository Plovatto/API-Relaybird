import type { FileKind } from '../../lib/file-signature.js';
import type { DocumentSourceType } from '../../database/schema/index.js';

const TEXT_FAMILY: readonly DocumentSourceType[] = ['pdf', 'docx', 'txt', 'md'];

export const isReplaceableSource = (sourceType: DocumentSourceType): boolean =>
  sourceType === 'csv' || TEXT_FAMILY.includes(sourceType);

export const replacementKindAllowed = (
  current: DocumentSourceType,
  detected: FileKind,
): boolean => TEXT_FAMILY.includes(current) && TEXT_FAMILY.includes(detected);
