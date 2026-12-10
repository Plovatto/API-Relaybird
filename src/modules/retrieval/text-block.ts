interface HeadingBlock {
  kind: 'heading';
  level: number;
  text: string;
}

interface ParagraphBlock {
  kind: 'paragraph';
  text: string;
}

export type TextBlock = HeadingBlock | ParagraphBlock;
