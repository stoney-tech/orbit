const fs = require('node:fs');
const path = require('node:path');
const [desktopPath] = process.argv.slice(2).filter(argument => argument !== '--check');
const desktop = path.resolve(desktopPath || path.join(__dirname, '../../orbit-about-website/.sites-checkout'));
const ts = require(path.join(desktop, 'node_modules/typescript'));
const source = ts.createSourceFile('falling-lines-core.ts',
  fs.readFileSync(path.join(desktop, 'app/falling-lines-core.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const android = path.resolve(__dirname, '../app/src/main/java/com/example/orbittv/LinuxFallingLines.kt');

function expression(node) {
  if (ts.isNumericLiteral(node)) {
    const n = node.getText(source);
    return (n.startsWith('.') ? '0' + n : n) + 'f';
  }
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return '(' + expression(node.expression) + ')';
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return '-' + expression(node.operand);
  if (ts.isBinaryExpression(node) && /^[+*/%<>\-=]+$|^&&$/.test(node.operatorToken.getText(source))) {
    return expression(node.left) + ' ' + node.operatorToken.getText(source) + ' ' + expression(node.right);
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression.getText(source);
    const kotlin = /^Math\.(exp|floor|ceil|min|max)$/.test(callee) ? callee.replace('Math.', 'kotlin.math.') : null;
    if (kotlin) return kotlin + '(' + node.arguments.map(expression).join(', ') + ')';
  }
  throw Error('Unsupported portable expression ' + node.getText(source));
}

const declarations = source.statements.map(statement => {
  if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
    const {name, initializer} = statement.declarationList.declarations[0];
    if (!initializer || !ts.isNumericLiteral(initializer)) throw Error('Expected a numeric constant');
    const literal = initializer.getText(source);
    return '    const val ' + name.getText(source) + ' = ' + (/^\d+$/.test(literal) ? literal : expression(initializer));
  }
  if (ts.isFunctionDeclaration(statement) && statement.body?.statements.length === 1) {
    const result = statement.body.statements[0];
    if (!ts.isReturnStatement(result) || !result.expression ||
        !statement.parameters.every(param => param.type?.kind === ts.SyntaxKind.NumberKeyword)) {
      throw Error('Expected a single numeric return expression');
    }
    const resultType = statement.type?.kind === ts.SyntaxKind.BooleanKeyword ? 'Boolean' : 'Float';
    return '    fun ' + statement.name.text + '(' +
      statement.parameters.map(param => param.name.getText(source) + ': Float').join(', ') +
      '): ' + resultType + ' =\n        ' + expression(result.expression);
  }
  throw Error('Unsupported portable declaration ' + statement.getText(source));
});

const generated = 'package com.example.orbittv\n\n// Generated from the shipped Linux scene’s app/falling-lines-core.ts by scripts/sync-visualizer-core.cjs.\n' +
  'internal object LinuxFallingLines {\n' + declarations.join('\n\n') + '\n}\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(android, 'utf8') !== generated) throw Error('The checked-in Android core is out of sync with desktop');
} else fs.writeFileSync(android, generated);
