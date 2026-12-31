import Parser from 'tree-sitter';
import JavaScript from 'tree-sitter-javascript';
import Python from 'tree-sitter-python';
import path from 'node:path';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  SupportedParseLanguage,
  SymbolKind,
} from '../../src/types/repository.ts';

type SyntaxNode = Parser.SyntaxNode;

interface ScopeEntry {
  name: string;
  kind: 'class' | 'function';
}

const JS_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs']);
const PY_EXTENSIONS = new Set(['.py']);

const jsParser = new Parser();
jsParser.setLanguage(JavaScript as unknown as Parser.Language);

const pyParser = new Parser();
pyParser.setLanguage(Python as unknown as Parser.Language);

export function detectParseLanguage(filePath: string): SupportedParseLanguage | null {
  const ext = path.extname(filePath).toLowerCase();
  if (JS_EXTENSIONS.has(ext)) return 'javascript';
  if (PY_EXTENSIONS.has(ext)) return 'python';
  return null;
}

export function parseSyntaxTree(
  language: SupportedParseLanguage,
  source: string
): Parser.Tree {
  return language === 'javascript' ? jsParser.parse(source) : pyParser.parse(source);
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function extractJsParameters(fnNode: SyntaxNode): string[] {
  const formalParams = fnNode.childForFieldName('parameters');
  if (formalParams) {
    const params: string[] = [];
    for (const child of formalParams.namedChildren) {
      if (child.type === 'comment') continue;
      const cleaned = collapseWhitespace(child.text);
      if (cleaned) params.push(cleaned);
    }
    return params;
  }

  // Unparenthesized single-argument arrow function: x => x * 2
  const singleParam = fnNode.childForFieldName('parameter');
  if (singleParam) {
    const cleaned = collapseWhitespace(singleParam.text);
    return cleaned ? [cleaned] : [];
  }

  return [];
}

function extractPyParameters(paramsNode: SyntaxNode | null): string[] {
  if (!paramsNode) return [];
  const params: string[] = [];
  for (const child of paramsNode.namedChildren) {
    if (
      child.type === 'comment' ||
      child.type === 'positional_separator' ||
      child.type === 'keyword_separator'
    ) {
      continue;
    }
    const cleaned = collapseWhitespace(child.text);
    if (cleaned) params.push(cleaned);
  }
  return params;
}

function hasChildType(node: SyntaxNode, type: string): boolean {
  return node.children.some((child) => child.type === type);
}

function makeSymbolId(
  filePath: string,
  kind: SymbolKind,
  name: string,
  startLine: number,
  endLine: number
): string {
  return `${filePath}::${kind}::${name}::${startLine}-${endLine}`;
}

function extractFromJavaScript(filePath: string, source: string): FileAnalysisResult {
  const tree = jsParser.parse(source);
  const symbols: ExtractedSymbol[] = [];
  const seen = new Set<string>();

  function pushSymbol(sym: Omit<ExtractedSymbol, 'id'>) {
    const key = `${sym.kind}:${sym.name}:${sym.startLine}:${sym.endLine}`;
    if (seen.has(key)) return;
    seen.add(key);
    symbols.push({
      ...sym,
      id: makeSymbolId(filePath, sym.kind, sym.name, sym.startLine, sym.endLine),
    });
  }

  function visit(node: SyntaxNode, scopeStack: ScopeEntry[]) {
    const currentParent = scopeStack[scopeStack.length - 1];

    if (node.type === 'class_declaration') {
      const nameNode = node.childForFieldName('name');
      const className = nameNode?.text?.trim() || 'AnonymousClass';
      pushSymbol({
        name: className,
        kind: 'class',
        language: 'javascript',
        filePath,
        parameters: [],
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentName: currentParent?.name,
      });

      const body = node.childForFieldName('body');
      if (body) {
        visitChildren(body, [...scopeStack, { name: className, kind: 'class' }]);
      }
      return;
    }

    if (node.type === 'function_declaration' || node.type === 'generator_function_declaration') {
      const nameNode = node.childForFieldName('name');
      const fnName = nameNode?.text?.trim();
      if (fnName) {
        pushSymbol({
          name: fnName,
          kind: 'function',
          language: 'javascript',
          filePath,
          parameters: extractJsParameters(node),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          parentName: currentParent?.name,
          isAsync: hasChildType(node, 'async'),
          isGenerator:
            node.type === 'generator_function_declaration' || hasChildType(node, '*'),
        });

        const body = node.childForFieldName('body');
        if (body) {
          visitChildren(body, [...scopeStack, { name: fnName, kind: 'function' }]);
        }
        return;
      }
    }

    if (node.type === 'method_definition') {
      const nameNode = node.childForFieldName('name');
      const methodName = nameNode?.text?.trim();
      if (methodName) {
        const isClassMethod = currentParent?.kind === 'class';
        pushSymbol({
          name: methodName,
          kind: isClassMethod ? 'method' : 'function',
          language: 'javascript',
          filePath,
          parameters: extractJsParameters(node),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          parentName: currentParent?.name,
          isAsync: hasChildType(node, 'async'),
          isGenerator: hasChildType(node, '*'),
        });

        const body = node.childForFieldName('body');
        if (body) {
          visitChildren(body, [...scopeStack, { name: methodName, kind: 'function' }]);
        }
        return;
      }
    }

    if (node.type === 'field_definition') {
      const propNode = node.childForFieldName('property');
      const valueNode = node.childForFieldName('value');
      const propName = propNode?.text?.trim();
      if (
        propName &&
        valueNode &&
        (valueNode.type === 'arrow_function' ||
          valueNode.type === 'function_expression' ||
          valueNode.type === 'generator_function')
      ) {
        pushSymbol({
          name: propName,
          kind: currentParent?.kind === 'class' ? 'method' : 'arrow_function',
          language: 'javascript',
          filePath,
          parameters: extractJsParameters(valueNode),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          parentName: currentParent?.name,
          isAsync: hasChildType(valueNode, 'async'),
          isGenerator:
            valueNode.type === 'generator_function' || hasChildType(valueNode, '*'),
        });

        const body = valueNode.childForFieldName('body');
        if (body) {
          visitChildren(body, [...scopeStack, { name: propName, kind: 'function' }]);
        }
        return;
      }
    }

    if (node.type === 'variable_declarator') {
      const nameNode = node.childForFieldName('name');
      const valueNode = node.childForFieldName('value');
      const varName = nameNode?.type === 'identifier' ? nameNode.text.trim() : null;

      if (varName && valueNode) {
        if (
          valueNode.type === 'arrow_function' ||
          valueNode.type === 'function_expression' ||
          valueNode.type === 'generator_function'
        ) {
          pushSymbol({
            name: varName,
            kind: valueNode.type === 'arrow_function' ? 'arrow_function' : 'function',
            language: 'javascript',
            filePath,
            parameters: extractJsParameters(valueNode),
            startLine: valueNode.startPosition.row + 1,
            endLine: valueNode.endPosition.row + 1,
            parentName: currentParent?.name,
            isAsync: hasChildType(valueNode, 'async'),
            isGenerator:
              valueNode.type === 'generator_function' || hasChildType(valueNode, '*'),
          });

          const body = valueNode.childForFieldName('body');
          if (body) {
            visitChildren(body, [...scopeStack, { name: varName, kind: 'function' }]);
          }
          return;
        }

        if (valueNode.type === 'class') {
          pushSymbol({
            name: varName,
            kind: 'class',
            language: 'javascript',
            filePath,
            parameters: [],
            startLine: valueNode.startPosition.row + 1,
            endLine: valueNode.endPosition.row + 1,
            parentName: currentParent?.name,
          });
          const body = valueNode.childForFieldName('body');
          if (body) {
            visitChildren(body, [...scopeStack, { name: varName, kind: 'class' }]);
          }
          return;
        }
      }
    }

    if (node.type === 'assignment_expression') {
      const leftNode = node.childForFieldName('left');
      const rightNode = node.childForFieldName('right');
      if (
        leftNode &&
        rightNode &&
        (rightNode.type === 'arrow_function' ||
          rightNode.type === 'function_expression' ||
          rightNode.type === 'generator_function')
      ) {
        let assignedName: string | null = null;
        if (leftNode.type === 'identifier') {
          assignedName = leftNode.text.trim();
        } else if (leftNode.type === 'member_expression') {
          assignedName = leftNode.childForFieldName('property')?.text?.trim() || null;
        }

        if (assignedName) {
          pushSymbol({
            name: assignedName,
            kind: rightNode.type === 'arrow_function' ? 'arrow_function' : 'function',
            language: 'javascript',
            filePath,
            parameters: extractJsParameters(rightNode),
            startLine: rightNode.startPosition.row + 1,
            endLine: rightNode.endPosition.row + 1,
            parentName: currentParent?.name,
            isAsync: hasChildType(rightNode, 'async'),
            isGenerator:
              rightNode.type === 'generator_function' || hasChildType(rightNode, '*'),
          });

          const body = rightNode.childForFieldName('body');
          if (body) {
            visitChildren(body, [...scopeStack, { name: assignedName, kind: 'function' }]);
          }
          return;
        }
      }
    }

    if (node.type === 'pair') {
      const keyNode = node.childForFieldName('key');
      const valueNode = node.childForFieldName('value');
      const keyName = keyNode?.text?.replace(/^['"]|['"]$/g, '').trim();
      if (
        keyName &&
        valueNode &&
        (valueNode.type === 'arrow_function' ||
          valueNode.type === 'function_expression' ||
          valueNode.type === 'generator_function')
      ) {
        pushSymbol({
          name: keyName,
          kind: valueNode.type === 'arrow_function' ? 'arrow_function' : 'function',
          language: 'javascript',
          filePath,
          parameters: extractJsParameters(valueNode),
          startLine: valueNode.startPosition.row + 1,
          endLine: valueNode.endPosition.row + 1,
          parentName: currentParent?.name,
          isAsync: hasChildType(valueNode, 'async'),
          isGenerator:
            valueNode.type === 'generator_function' || hasChildType(valueNode, '*'),
        });

        const body = valueNode.childForFieldName('body');
        if (body) {
          visitChildren(body, [...scopeStack, { name: keyName, kind: 'function' }]);
        }
        return;
      }
    }

    visitChildren(node, scopeStack);
  }

  function visitChildren(node: SyntaxNode, scopeStack: ScopeEntry[]) {
    for (const child of node.namedChildren) {
      visit(child, scopeStack);
    }
  }

  visit(tree.rootNode, []);
  symbols.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));

  return {
    filePath,
    language: 'javascript',
    symbols,
    ...(tree.rootNode.hasError
      ? { parseError: 'Syntax error detected in file; partial symbols extracted.' }
      : {}),
  };
}

function extractFromPython(filePath: string, source: string): FileAnalysisResult {
  const tree = pyParser.parse(source);
  const symbols: ExtractedSymbol[] = [];
  const seen = new Set<string>();

  function pushSymbol(sym: Omit<ExtractedSymbol, 'id'>) {
    const key = `${sym.kind}:${sym.name}:${sym.startLine}:${sym.endLine}`;
    if (seen.has(key)) return;
    seen.add(key);
    symbols.push({
      ...sym,
      id: makeSymbolId(filePath, sym.kind, sym.name, sym.startLine, sym.endLine),
    });
  }

  function visit(node: SyntaxNode, scopeStack: ScopeEntry[]) {
    const currentParent = scopeStack[scopeStack.length - 1];

    if (node.type === 'class_definition') {
      const nameNode = node.childForFieldName('name');
      const className = nameNode?.text?.trim() || 'AnonymousClass';
      pushSymbol({
        name: className,
        kind: 'class',
        language: 'python',
        filePath,
        parameters: [],
        startLine: node.startPosition.row + 1,
        endLine: node.endPosition.row + 1,
        parentName: currentParent?.name,
      });

      const body = node.childForFieldName('body');
      if (body) {
        visitChildren(body, [...scopeStack, { name: className, kind: 'class' }]);
      }
      return;
    }

    if (node.type === 'function_definition') {
      const nameNode = node.childForFieldName('name');
      const fnName = nameNode?.text?.trim();
      if (fnName) {
        const isClassMethod = currentParent?.kind === 'class';
        pushSymbol({
          name: fnName,
          kind: isClassMethod ? 'method' : 'function',
          language: 'python',
          filePath,
          parameters: extractPyParameters(node.childForFieldName('parameters')),
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
          parentName: currentParent?.name,
          isAsync: hasChildType(node, 'async'),
        });

        const body = node.childForFieldName('body');
        if (body) {
          visitChildren(body, [...scopeStack, { name: fnName, kind: 'function' }]);
        }
        return;
      }
    }

    visitChildren(node, scopeStack);
  }

  function visitChildren(node: SyntaxNode, scopeStack: ScopeEntry[]) {
    for (const child of node.namedChildren) {
      visit(child, scopeStack);
    }
  }

  visit(tree.rootNode, []);
  symbols.sort((a, b) => a.startLine - b.startLine || a.name.localeCompare(b.name));

  return {
    filePath,
    language: 'python',
    symbols,
    ...(tree.rootNode.hasError
      ? { parseError: 'Syntax error detected in file; partial symbols extracted.' }
      : {}),
  };
}

export function parseSourceSymbols(
  filePath: string,
  language: SupportedParseLanguage,
  source: string
): FileAnalysisResult {
  if (language === 'javascript') {
    return extractFromJavaScript(filePath, source);
  }
  return extractFromPython(filePath, source);
}
