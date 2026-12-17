// The library never writes to the console in production (Architecture §11, Build hygiene).
// Diagnostics are allowed only behind the guard that consumer bundlers strip from
// production builds:
//
//   if (process.env.NODE_ENV !== 'production') { console.warn(…); }
//   process.env.NODE_ENV !== 'production' && console.warn(…);

const isNodeEnv = (node) =>
  node.type === 'MemberExpression' &&
  !node.computed &&
  node.property.name === 'NODE_ENV' &&
  node.object.type === 'MemberExpression' &&
  !node.object.computed &&
  node.object.property.name === 'env' &&
  node.object.object.type === 'Identifier' &&
  node.object.object.name === 'process';

const isProductionLiteral = (node) => node.type === 'Literal' && node.value === 'production';

const isDevelopmentGuard = (node) =>
  node.type === 'BinaryExpression' &&
  (node.operator === '!==' || node.operator === '!=') &&
  ((isNodeEnv(node.left) && isProductionLiteral(node.right)) ||
    (isProductionLiteral(node.left) && isNodeEnv(node.right)));

const isInside = (node, container) =>
  container !== null && node.range[0] >= container.range[0] && node.range[1] <= container.range[1];

const isGuarded = (node, ancestors) =>
  ancestors.some(
    (ancestor) =>
      (ancestor.type === 'IfStatement' &&
        isDevelopmentGuard(ancestor.test) &&
        isInside(node, ancestor.consequent)) ||
      (ancestor.type === 'LogicalExpression' &&
        ancestor.operator === '&&' &&
        isDevelopmentGuard(ancestor.left) &&
        isInside(node, ancestor.right)),
  );

export const noUnguardedConsole = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "Disallow console use outside `if (process.env.NODE_ENV !== 'production')` development diagnostics",
    },
    messages: {
      unguarded:
        "The library never writes to the console in production: wrap this in `if (process.env.NODE_ENV !== 'production') { … }` (Architecture §11).",
    },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;
    return {
      'Program:exit'(program) {
        const globalScope = sourceCode.getScope(program);
        const references = [
          ...(globalScope.set.get('console')?.references ?? []),
          ...globalScope.through.filter((reference) => reference.identifier.name === 'console'),
        ];
        for (const { identifier } of references) {
          if (!isGuarded(identifier, sourceCode.getAncestors(identifier))) {
            context.report({ node: identifier, messageId: 'unguarded' });
          }
        }
      },
    };
  },
};
