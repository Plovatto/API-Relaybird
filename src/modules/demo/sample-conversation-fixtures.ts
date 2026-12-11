import type { MessageFeedback } from '../../database/schema/index.js';

export type SampleLocale = 'en' | 'pt';

interface AnsweredSample {
  locale: SampleLocale;
  question: string;
  answer: string;
  documentTitle: string;
  snippet: string;
  feedback: MessageFeedback | null;
}

interface UnansweredSample {
  locale: SampleLocale;
  question: string;
  reply: string;
}

interface HandoffSample {
  locale: SampleLocale;
  question: string;
  aiReply: string;
  humanRequest: string;
  agentReply: string;
  thanks: string;
}

interface WaitingSample {
  locale: SampleLocale;
  question: string;
  aiReply: string;
  humanRequest: string;
  contact: { name: string; email: string } | null;
}

export const ANSWERED_SAMPLES: AnsweredSample[] = [
  {
    locale: 'en',
    question: 'Which plant is best for a beginner?',
    answer:
      'The golden pothos and the snake plant are the two plants we recommend most often for beginners, because they forgive missed waterings and tolerate low light.',
    documentTitle: 'Catalog and prices',
    snippet: 'The golden pothos and the snake plant are the two plants we recommend most often.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'How much does local delivery cost?',
    answer:
      'Delivery costs $6 in Zone 1, $9 in Zone 2 and $14 in Zone 3. It is free on orders over $75, $100 and $150 respectively.',
    documentTitle: 'Delivery and pickup',
    snippet: 'Zone 1: $6, free over $75. Zone 2: $9, free over $100. Zone 3: $14, free over $150.',
    feedback: 'helpful',
  },
  {
    locale: 'pt',
    question: 'Vocês entregam em todo o país?',
    answer:
      'Sim, enviamos plantas em vasos de até 6 polegadas por UPS Ground, com taxa fixa de $12 e frete grátis acima de $120. Não enviamos para o Alasca nem para o Havaí.',
    documentTitle: 'Delivery and pickup',
    snippet: 'The flat rate is $12 with UPS Ground. Shipping is free on orders over $120.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'What is your return policy for plants?',
    answer:
      'Plants can be returned within 30 days of purchase under the Thrive Guarantee, for one exchange or store credit.',
    documentTitle: 'Returns and exchanges',
    snippet: 'Plants: 30 days from purchase (the Thrive Guarantee). One exchange or store credit.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'Is there parking at the shop?',
    answer:
      'Yes. Free customer parking is available in the lot behind the shop, with 12 spaces, entered from 2nd Avenue.',
    documentTitle: 'Hours and contact',
    snippet: 'Free customer parking is available in the lot behind the shop, which has 12 spaces.',
    feedback: null,
  },
  {
    locale: 'pt',
    question: 'Quanto custa uma jiboia pequena?',
    answer:
      'A jiboia (golden pothos) em vaso de 4 polegadas custa $12 e a de 6 polegadas custa $22.',
    documentTitle: 'Catalog and prices',
    snippet: 'Golden pothos, 4 inch, $12. Golden pothos, 6 inch, $22.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'Can I pick up my order today?',
    answer:
      'Store pickup is free. Orders placed online or by phone are ready for pickup within 2 hours during opening hours, and we hold them for 7 days.',
    documentTitle: 'Delivery and pickup',
    snippet:
      'Store pickup is free. Orders are ready for pickup within 2 hours during opening hours.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'How often should I water a snake plant?',
    answer:
      'Snake plants forgive missed waterings. Let the soil dry out between waterings and water less in winter.',
    documentTitle: 'Plant care guide',
    snippet: 'Snake plant: water only when the soil is completely dry.',
    feedback: 'not_helpful',
  },
  {
    locale: 'en',
    question: 'Which payment methods do you accept?',
    answer: 'We accept the payment methods listed in our catalog, including cards and gift cards.',
    documentTitle: 'Catalog and prices',
    snippet: 'Payment methods are listed at the end of the catalog.',
    feedback: 'not_helpful',
  },
  {
    locale: 'pt',
    question: 'Posso devolver um vaso que comprei semana passada?',
    answer:
      'Sim. Vasos, ferramentas e suprimentos podem ser devolvidos em até 14 dias, sem uso e sem danos, com reembolso na forma de pagamento original.',
    documentTitle: 'Returns and exchanges',
    snippet:
      'Pots, tools and supplies: 14 days from purchase. Refund to the original payment method.',
    feedback: 'helpful',
  },
  {
    locale: 'en',
    question: 'Do you ship in winter?',
    answer:
      'We pause shipping to destinations where the forecast is below 35 or above 95 degrees Fahrenheit, then ship as soon as the weather allows.',
    documentTitle: 'Delivery and pickup',
    snippet: 'We pause shipping to destinations where the forecast is below 35 degrees Fahrenheit.',
    feedback: null,
  },
  {
    locale: 'en',
    question: 'Which plants are safe for cats?',
    answer:
      'Our plant care guide lists which plants are toxic to pets. Check the plant you are considering before bringing it home.',
    documentTitle: 'Frequently asked questions',
    snippet: 'Plant care and pets: some of our plants are toxic to cats and dogs.',
    feedback: 'helpful',
  },
];

export const UNANSWERED_SAMPLES: UnansweredSample[] = [
  {
    locale: 'en',
    question: 'Do you offer landscaping services for gardens?',
    reply: 'I could not find that in the shop information. A team member can help you with it.',
  },
  {
    locale: 'en',
    question: 'Can you recommend a florist for a wedding?',
    reply: 'I could not find that in the shop information. A team member can help you with it.',
  },
  {
    locale: 'pt',
    question: 'Vocês vendem sementes de tomate?',
    reply: 'Não encontrei essa informação nos dados da loja. Um atendente pode ajudar.',
  },
  {
    locale: 'en',
    question: 'Do you have a loyalty app for iPhone?',
    reply: 'I could not find that in the shop information. A team member can help you with it.',
  },
];

export const HANDOFF_SAMPLES: HandoffSample[] = [
  {
    locale: 'en',
    question: 'My Monstera arrived with yellow leaves.',
    aiReply:
      'I am sorry to hear that. Damaged deliveries are covered, and I can pass this to the team.',
    humanRequest: 'Yes, please let me talk to a person.',
    agentReply:
      'Hi, this is Alex. Please send us a photo of the plant and your order number and we will arrange an exchange.',
    thanks: 'Thank you, I will send the photo now.',
  },
  {
    locale: 'en',
    question: 'I want to cancel my delivery for Friday.',
    aiReply: 'Deliveries can be changed or cancelled before they leave the shop.',
    humanRequest: 'Can a human check my order?',
    agentReply:
      'Hi, this is Alex. I cancelled the Friday delivery and refunded the delivery fee to your card.',
    thanks: 'Perfect, thanks for the quick help.',
  },
  {
    locale: 'pt',
    question: 'Meu pedido chegou atrasado.',
    aiReply: 'Sinto muito pelo atraso. Posso chamar alguém da equipe para verificar.',
    humanRequest: 'Quero falar com um atendente, por favor.',
    agentReply:
      'Olá, aqui é o Alex. Verifiquei o rastreio e o pedido sai amanhã. Vamos devolver o valor do frete.',
    thanks: 'Obrigada pela ajuda!',
  },
  {
    locale: 'en',
    question: 'Can I book a workshop for ten people?',
    aiReply: 'Workshops can be cancelled up to 48 hours before they start.',
    humanRequest: 'I need to talk to someone about a group booking.',
    agentReply:
      'Hi, this is Alex. We can host ten people on Saturday afternoon. I will email you the details.',
    thanks: 'Great, I will watch for the email.',
  },
  {
    locale: 'en',
    question: 'My gift card code does not work.',
    aiReply: 'I cannot check gift card codes, but I can pass this to the team.',
    humanRequest: 'Please connect me to an agent.',
    agentReply: 'Hi, this is Alex. The code had a typo on our side. I sent you a new one by email.',
    thanks: 'It works now, thank you!',
  },
];

export const WAITING_SAMPLES: WaitingSample[] = [
  {
    locale: 'en',
    question: 'Where is my order? It was due yesterday.',
    aiReply: 'I am sorry about the delay. I can pass this to the team.',
    humanRequest: 'Yes, please connect me with a person.',
    contact: { name: 'Jordan Blake', email: 'jordan.blake@example.com' },
  },
  {
    locale: 'pt',
    question: 'Posso trocar uma planta que não se adaptou?',
    aiReply: 'Posso chamar alguém da equipe para ajudar com a troca.',
    humanRequest: 'Sim, quero falar com alguém.',
    contact: null,
  },
];

export const OPEN_AI_SAMPLE = {
  locale: 'en',
  question: 'Do you sell self-watering pots?',
  reply:
    'Our catalog lists pots and supplies. Tell me the size and I can point you to the options.',
} as const;
