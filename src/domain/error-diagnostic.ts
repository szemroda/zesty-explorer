import { Result, Schema, type SchemaAST, type SchemaIssue } from 'effect';
import type { ExplorerDecodingIssue, ExplorerError, SafeRequestUrl } from './types';

const maximumIssues = 20;
const secretQueryParameter = /auth|credential|key|password|secret|sid|token/i;

export function safeRequestUrl(value: string): SafeRequestUrl {
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    url.hash = '';
    const secretParameters = [...url.searchParams.keys()].filter((key) =>
      secretQueryParameter.test(key),
    );
    for (const key of secretParameters) url.searchParams.delete(key);
    return url.toString() as SafeRequestUrl;
  } catch {
    return '[invalid request URL]' as SafeRequestUrl;
  }
}

function receivedType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function baseType(ast: SchemaAST.AST): string {
  if (ast._tag === 'String' || ast._tag === 'TemplateLiteral') return 'string';
  if (ast._tag === 'Number') return 'number';
  if (ast._tag === 'Boolean') return 'boolean';
  if (ast._tag === 'BigInt') return 'bigint';
  if (ast._tag === 'Symbol' || ast._tag === 'UniqueSymbol') return 'symbol';
  if (ast._tag === 'Arrays') return 'array';
  if (ast._tag === 'Objects' || ast._tag === 'ObjectKeyword') return 'object';
  if (ast._tag === 'Undefined' || ast._tag === 'Void') return 'undefined';
  if (ast._tag === 'Null') return 'null';
  if (ast._tag === 'Never') return 'no value';
  if (ast._tag === 'Enum') return 'enum value';
  if (ast._tag === 'Literal') return typeof ast.literal;
  if (ast._tag === 'Union') return [...new Set(ast.types.map(expectedType))].join(' or ');
  return 'value';
}

// Names the type a value needed, including that it failed a check such as a ZUID format.
function expectedType(ast: SchemaAST.AST): string {
  const base = baseType(ast);
  if (!ast.checks) return base;
  return base === 'string'
    ? 'string matching required format'
    : `${base} satisfying required constraint`;
}

// The schema a pointer segment leads to, so issues below it can name what was expected.
function childAst(ast: SchemaAST.AST | undefined, segment: PropertyKey): SchemaAST.AST | undefined {
  if (ast?._tag === 'Objects') {
    return (
      ast.propertySignatures.find((property) => property.name === segment)?.type ??
      ast.indexSignatures[0]?.type
    );
  }
  if (ast?._tag === 'Arrays') {
    return (typeof segment === 'number' ? ast.elements[segment] : undefined) ?? ast.rest[0];
  }
  return undefined;
}

function appendPath(path: string, segment: PropertyKey): string {
  if (typeof segment === 'number') return `${path}[${segment}]`;
  if (typeof segment === 'string' && /^[A-Za-z_$][\w$]*$/.test(segment)) {
    return `${path}.${segment}`;
  }
  return `${path}[${JSON.stringify(String(segment))}]`;
}

function collectIssues(issue: SchemaIssue.Issue): {
  readonly issues: readonly ExplorerDecodingIssue[];
  readonly omitted: boolean;
} {
  const issues: ExplorerDecodingIssue[] = [];
  let omitted = false;

  function add(path: string, expected: string, received: string) {
    if (issues.length >= maximumIssues) {
      omitted = true;
      return;
    }
    issues.push({ path, expected, received });
  }

  // `ast` is the schema expected at `path`, when the issue itself does not carry it.
  function visit(current: SchemaIssue.Issue, path: string, ast: SchemaAST.AST | undefined) {
    if (issues.length >= maximumIssues) {
      omitted = true;
      return;
    }
    if (current._tag === 'Pointer') {
      let nestedPath = path;
      let nestedAst = ast;
      for (const segment of current.path) {
        nestedPath = appendPath(nestedPath, segment);
        nestedAst = childAst(nestedAst, segment);
      }
      visit(current.issue, nestedPath, nestedAst);
      return;
    }
    if (current._tag === 'Composite') {
      visitAll(current.issues, path, current.ast);
      return;
    }
    if (current._tag === 'AnyOf') {
      // With no member of the input's type, name every allowed type. Otherwise the members of
      // that type say what is wrong inside the value.
      if (current.issues.length === 0) {
        add(path, baseType(current.ast), receivedType(current.input));
      } else {
        visitAll(current.issues, path, current.ast);
      }
      return;
    }
    if (current._tag === 'Encoding') {
      visit(current.issue, path, current.ast);
      return;
    }
    // A check's own issue can point deeper, for example at the field a struct check rejects.
    if (current._tag === 'Filter') {
      visit(current.issue, path, ast);
      return;
    }
    if (current._tag === 'MissingKey') {
      add(path, ast ? expectedType(ast) : 'value', 'missing');
      return;
    }
    if (current._tag === 'UnexpectedKey') {
      add(path, 'no additional value', receivedType(current.input));
      return;
    }
    if (current._tag === 'InvalidType') {
      add(path, baseType(current.ast), receivedType(current.input));
      return;
    }
    // A value its schema or one of its checks rejects outright.
    add(path, ast ? expectedType(ast) : 'valid value', receivedType(current.input));
  }

  function visitAll(children: readonly SchemaIssue.Issue[], path: string, ast: SchemaAST.AST) {
    for (const child of children) {
      if (issues.length >= maximumIssues) {
        omitted = true;
        return;
      }
      visit(child, path, ast);
    }
  }

  visit(issue, '$', undefined);
  return { issues, omitted };
}

function unsupportedShapeError(message: string, schemaError: Schema.SchemaError): ExplorerError {
  const collected = collectIssues(schemaError.issue);
  return {
    kind: 'decoding',
    message,
    diagnostic: {
      issues: collected.issues,
      ...(collected.omitted ? { issuesOmitted: true } : {}),
    },
  };
}

/** Decodes Zesty's `input`, failing with `message` and the paths and types that did not fit. */
export function decodeShape<Value>(
  schema: Schema.Decoder<Value>,
  message: string,
  input: unknown,
): Result.Result<Value, ExplorerError> {
  // Without `reportInput`, issues do not say what type each value had.
  return Schema.decodeUnknownResult(schema, { errors: 'all', reportInput: true })(input).pipe(
    Result.mapError((error) => unsupportedShapeError(message, error)),
  );
}
