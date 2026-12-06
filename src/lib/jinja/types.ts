export type StmtNode =
  | { kind: 'Text'; value: string; line: number }
  | { kind: 'Print'; expr: ExprNode; line: number }
  | {
      kind: 'If';
      branches: Array<{ test: ExprNode | null; body: StmtNode[]; line: number }>;
      line: number;
    }
  | {
      kind: 'For';
      targets: string[];
      iter: ExprNode;
      filter: ExprNode | null;
      body: StmtNode[];
      elseBody: StmtNode[];
      line: number;
    }
  | {
      kind: 'Set';
      target: SetTarget;
      value: ExprNode;
      line: number;
    }
  | {
      kind: 'SetBlock';
      target: string;
      body: StmtNode[];
      line: number;
    }
  | {
      kind: 'Macro';
      name: string;
      params: Array<{ name: string; defaultValue: ExprNode | null }>;
      body: StmtNode[];
      line: number;
    }
  | {
      kind: 'Do';
      expr: ExprNode;
      line: number;
    };

export type SetTarget =
  | { kind: 'Var'; name: string }
  | { kind: 'Member'; object: string; property: string };

export type ExprNode =
  | { kind: 'String'; value: string }
  | { kind: 'Number'; value: number }
  | { kind: 'Boolean'; value: boolean }
  | { kind: 'Null' }
  | { kind: 'Identifier'; name: string }
  | { kind: 'Array'; elements: ExprNode[] }
  | { kind: 'Object'; entries: Array<{ key: ExprNode; value: ExprNode }> }
  | { kind: 'Member'; object: ExprNode; property: string }
  | { kind: 'Index'; object: ExprNode; index: ExprNode }
  | { kind: 'Slice'; object: ExprNode; start: ExprNode | null; end: ExprNode | null; step: ExprNode | null }
  | { kind: 'Unary'; op: 'not' | '-' | '+'; arg: ExprNode }
  | { kind: 'Binary'; op: string; left: ExprNode; right: ExprNode }
  | { kind: 'Ternary'; test: ExprNode; consequent: ExprNode; alternate: ExprNode }
  | {
      kind: 'Call';
      callee: ExprNode;
      args: Array<{ name: string | null; value: ExprNode }>;
    }
  | {
      kind: 'Filter';
      expr: ExprNode;
      name: string;
      args: Array<{ name: string | null; value: ExprNode }>;
    }
  | {
      kind: 'Test';
      expr: ExprNode;
      name: string;
      negated: boolean;
      args: Array<{ name: string | null; value: ExprNode }>;
    };

export type InferredArgKind =
  | 'messages'
  | 'tools'
  | 'boolean'
  | 'string'
  | 'number'
  | 'array'
  | 'object'
  | 'unknown';

export interface InferredArg {
  name: string;
  tsType: string;
  kind: InferredArgKind;
  required: boolean;
  defaultValue: unknown;
  description: string;
  usedPaths: string[];
}

export interface AnalysisResult {
  args: InferredArg[];
  messageFields: string[];
  toolCallFields: string[];
  hasToolCallFunctionWrapper: boolean;
  hasToolsArray: boolean;
  hasSystemRoleCheck: boolean;
  hasToolRoleCheck: boolean;
  usesAddGenerationPrompt: boolean;
}

export interface TsGenOptions {
  functionName: string;
  includeTypes: boolean;
  concatStyle: 'plus' | 'array';
  includeComments: boolean;
  safeAccess: boolean;
}

export class JinjaSyntaxError extends Error {
  line: number;
  column: number;

  constructor(message: string, line: number, column: number) {
    super(`${message} (${line}行目:${column}列目)`);
    this.name = 'JinjaSyntaxError';
    this.line = line;
    this.column = column;
  }
}
