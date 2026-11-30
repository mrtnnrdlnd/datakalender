/**
 * A tiny, safe arithmetic language for derived graph series. Expressions are
 * compiled once and evaluated per event; there is no `eval` and no access to
 * anything but the event's numeric metrics.
 *
 *   weather_temp_max - weather_temp_min
 *   (focus + reading) / 2
 *   max(weather_temp_max, 0) - min(weather_temp_min, 0)
 */

export type MetricExpressionEvaluator = (metrics: Readonly<Record<string, number>>) => number | null;

type ExpressionNode =
  | { kind: 'number'; value: number }
  | { kind: 'metric'; name: string }
  | { kind: 'unary'; operator: '+' | '-'; operand: ExpressionNode }
  | {
      kind: 'binary';
      operator: '+' | '-' | '*' | '/';
      left: ExpressionNode;
      right: ExpressionNode;
    }
  | { kind: 'call'; name: ExpressionFunctionName; args: ExpressionNode[] };

type ExpressionFunctionName = 'abs' | 'min' | 'max' | 'round' | 'floor' | 'ceil' | 'sqrt';

const FUNCTIONS = new Set<ExpressionFunctionName>([
  'abs',
  'min',
  'max',
  'round',
  'floor',
  'ceil',
  'sqrt',
]);

const IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*/;
const NUMBER_PATTERN = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

class ExpressionError extends Error {}

interface Cursor {
  source: string;
  index: number;
}

function skipWhitespace(cursor: Cursor): void {
  while (cursor.index < cursor.source.length && /\s/.test(cursor.source[cursor.index] ?? '')) {
    cursor.index += 1;
  }
}

function parseExpression(cursor: Cursor): ExpressionNode {
  let left = parseTerm(cursor);
  for (;;) {
    skipWhitespace(cursor);
    const operator = cursor.source[cursor.index];
    if (operator !== '+' && operator !== '-') return left;
    cursor.index += 1;
    left = {
      kind: 'binary',
      operator,
      left,
      right: parseTerm(cursor),
    };
  }
}

function parseTerm(cursor: Cursor): ExpressionNode {
  let left = parseUnary(cursor);
  for (;;) {
    skipWhitespace(cursor);
    const operator = cursor.source[cursor.index];
    if (operator !== '*' && operator !== '/') return left;
    cursor.index += 1;
    left = {
      kind: 'binary',
      operator,
      left,
      right: parseUnary(cursor),
    };
  }
}

function parseUnary(cursor: Cursor): ExpressionNode {
  skipWhitespace(cursor);
  const operator = cursor.source[cursor.index];
  if (operator === '+' || operator === '-') {
    cursor.index += 1;
    return { kind: 'unary', operator, operand: parseUnary(cursor) };
  }
  return parsePrimary(cursor);
}

function parsePrimary(cursor: Cursor): ExpressionNode {
  skipWhitespace(cursor);
  const source = cursor.source;
  const character = source[cursor.index];

  if (character === '(') {
    cursor.index += 1;
    const expression = parseExpression(cursor);
    skipWhitespace(cursor);
    if (source[cursor.index] !== ')') throw new ExpressionError('Saknar avslutande parentes.');
    cursor.index += 1;
    return expression;
  }

  const rest = source.slice(cursor.index);
  const numberMatch = NUMBER_PATTERN.exec(rest);
  if (numberMatch) {
    cursor.index += numberMatch[0].length;
    const value = Number(numberMatch[0]);
    if (!Number.isFinite(value)) throw new ExpressionError(`Ogiltigt tal: ${numberMatch[0]}.`);
    return { kind: 'number', value };
  }

  const identifierMatch = IDENTIFIER_PATTERN.exec(rest);
  if (!identifierMatch) {
    throw new ExpressionError(
      character
        ? `Oväntat tecken "${character}" vid position ${cursor.index + 1}.`
        : 'Uttrycket slutar oväntat.',
    );
  }
  const name = identifierMatch[0];
  cursor.index += name.length;
  skipWhitespace(cursor);

  if (source[cursor.index] === '(') {
    if (!FUNCTIONS.has(name as ExpressionFunctionName)) {
      throw new ExpressionError(`Okänd funktion: ${name}.`);
    }
    cursor.index += 1;
    const args: ExpressionNode[] = [];
    skipWhitespace(cursor);
    if (source[cursor.index] !== ')') {
      for (;;) {
        args.push(parseExpression(cursor));
        skipWhitespace(cursor);
        if (source[cursor.index] === ',') {
          cursor.index += 1;
          continue;
        }
        break;
      }
    }
    if (source[cursor.index] !== ')') throw new ExpressionError('Saknar avslutande parentes.');
    cursor.index += 1;
    const functionName = name as ExpressionFunctionName;
    if (functionName === 'min' || functionName === 'max') {
      if (args.length < 2) throw new ExpressionError(`${name}() kräver minst två argument.`);
    } else if (args.length !== 1) {
      throw new ExpressionError(`${name}() kräver exakt ett argument.`);
    }
    return { kind: 'call', name: functionName, args };
  }

  return { kind: 'metric', name };
}

function evaluate(node: ExpressionNode, metrics: Readonly<Record<string, number>>): number | null {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'metric': {
      const value = metrics[node.name];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }
    case 'unary': {
      const operand = evaluate(node.operand, metrics);
      if (operand === null) return null;
      return node.operator === '-' ? -operand : operand;
    }
    case 'binary': {
      const left = evaluate(node.left, metrics);
      if (left === null) return null;
      const right = evaluate(node.right, metrics);
      if (right === null) return null;
      let value: number;
      switch (node.operator) {
        case '+':
          value = left + right;
          break;
        case '-':
          value = left - right;
          break;
        case '*':
          value = left * right;
          break;
        case '/':
          if (Math.abs(right) < 1e-12) return null;
          value = left / right;
          break;
      }
      return Number.isFinite(value) ? value : null;
    }
    case 'call': {
      const values: number[] = [];
      for (const argument of node.args) {
        const value = evaluate(argument, metrics);
        if (value === null) return null;
        values.push(value);
      }
      const first = values[0] ?? 0;
      switch (node.name) {
        case 'abs':
          return Math.abs(first);
        case 'min':
          return Math.min(...values);
        case 'max':
          return Math.max(...values);
        case 'round':
          return Math.round(first);
        case 'floor':
          return Math.floor(first);
        case 'ceil':
          return Math.ceil(first);
        case 'sqrt':
          return first < 0 ? null : Math.sqrt(first);
      }
    }
  }
}

const compiled = new Map<string, MetricExpressionEvaluator | null>();

function parseExpressionSource(source: string): ExpressionNode {
  const trimmed = source.trim();
  if (trimmed.length === 0) throw new ExpressionError('Uttrycket är tomt.');
  const cursor: Cursor = { source: trimmed, index: 0 };
  const root = parseExpression(cursor);
  skipWhitespace(cursor);
  if (cursor.index !== trimmed.length) {
    throw new ExpressionError(`Oväntat tecken "${trimmed[cursor.index] ?? ''}" i uttrycket.`);
  }
  return root;
}

function collectReferences(node: ExpressionNode, names: Set<string>): void {
  switch (node.kind) {
    case 'metric':
      names.add(node.name);
      break;
    case 'unary':
      collectReferences(node.operand, names);
      break;
    case 'binary':
      collectReferences(node.left, names);
      collectReferences(node.right, names);
      break;
    case 'call':
      for (const argument of node.args) collectReferences(argument, names);
      break;
    case 'number':
      break;
  }
}

/** Metric keys referenced by an expression, ignoring function names. */
export function metricExpressionReferences(source: string): string[] {
  const names = new Set<string>();
  collectReferences(parseExpressionSource(source), names);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * Compiles an expression or throws a user-facing Swedish error. Results are
 * cached by source string, so a scene rebuild does not re-parse the grammar.
 */
export function compileMetricExpression(source: string): MetricExpressionEvaluator {
  const trimmed = source.trim();
  const cached = compiled.get(trimmed);
  if (cached === null) throw new ExpressionError('Ogiltigt uttryck.');
  if (cached) return cached;

  let root: ExpressionNode;
  try {
    root = parseExpressionSource(trimmed);
  } catch (error) {
    compiled.set(trimmed, null);
    if (error instanceof ExpressionError) throw error;
    throw new ExpressionError('Ogiltigt uttryck.');
  }

  const evaluator: MetricExpressionEvaluator = (metrics) => evaluate(root, metrics);
  compiled.set(trimmed, evaluator);
  return evaluator;
}

export function isValidMetricExpression(source: string): boolean {
  try {
    compileMetricExpression(source);
    return true;
  } catch {
    return false;
  }
}
