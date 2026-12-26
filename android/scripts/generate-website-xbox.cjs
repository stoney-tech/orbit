const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [website, kotlinRoot, assetRoot] = process.argv.slice(2).map(value => path.resolve(value));
assert.ok(website && kotlinRoot && assetRoot, 'Supply the Orbit website checkout and both generated directories.');
const shader = fs.readFileSync(path.join(website, 'public/visuals/xbox-scene.js'), 'utf8');
for (const [stage, suffix] of [['vertex', 'vert'], ['fragment', 'frag']]) {
  const source = shader.match(new RegExp('const ' + stage + 'Source=\x60([^\x60]+)\x60;'))?.[1];
  assert.ok(source, 'The website Xbox scene has no ' + stage + ' shader literal.');
  const directory = path.join(assetRoot, 'visuals');
  fs.mkdirSync(directory, {recursive: true});
  fs.writeFileSync(path.join(directory, 'xbox.' + suffix), source);
}

fs.copyFileSync(path.join(website, 'public/visuals/dimension-scenes.glsl'), path.join(assetRoot, 'visuals/dimension-scenes.glsl'));

const ts = require(path.join(website, 'node_modules/typescript'));
const source = ts.createSourceFile('xbox-math.ts', fs.readFileSync(path.join(website, 'app/xbox-math.ts'), 'utf8'),
  ts.ScriptTarget.Latest, true);
const methods = {'Math.min': 'minOf', 'Math.max': 'maxOf', 'Math.exp': 'exp', 'Math.sqrt': 'sqrt', 'Math.ceil': 'ceil'};
function expression(node) {
  if (ts.isNumericLiteral(node)) {
    const number = node.getText(source);
    return (number.startsWith('.') ? '0' + number : number) + 'f';
  }
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return '(' + expression(node.expression) + ')';
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return '-' + expression(node.operand);
  if (ts.isBinaryExpression(node) && /^[+*/-]$/.test(node.operatorToken.getText(source))) {
    return expression(node.left) + ' ' + node.operatorToken.getText(source) + ' ' + expression(node.right);
  }
  if (ts.isCallExpression(node) && Object.hasOwn(methods, node.expression.getText(source))) {
    return methods[node.expression.getText(source)] + '(' + node.arguments.map(expression).join(', ') + ')';
  }
  throw new Error('Unsupported portable Xbox expression: ' + node.getText(source));
}

const declarations = source.statements.map(statement => {
  if (ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
    const {name, initializer} = statement.declarationList.declarations[0];
    assert.ok(initializer && /^-?(?:\d+|(?:\d*\.\d+))$/.test(initializer.getText(source)));
    const literal = /Size$/.test(name.getText(source)) ? initializer.getText(source) : expression(initializer);
    return '    const val ' + name.getText(source) + ' = ' + literal;
  }
  if (ts.isFunctionDeclaration(statement) && statement.body?.statements.length === 1) {
    const [result] = statement.body.statements;
    assert.ok(ts.isReturnStatement(result) && result.expression &&
      statement.parameters.every(param => param.type?.kind === ts.SyntaxKind.NumberKeyword));
    return '    fun ' + statement.name.text + '(' +
      statement.parameters.map(param => param.name.getText(source) + ': Float').join(', ') + '): Float =\n        ' +
      expression(result.expression);
  }
  throw new Error('Unsupported portable Xbox declaration: ' + statement.getText(source));
});

const kotlin = path.join(kotlinRoot, 'com/example/orbittv');
fs.mkdirSync(kotlin, {recursive: true});
fs.writeFileSync(path.join(kotlin, 'WebsiteXboxMath.kt'),
  'package com.example.orbittv\n\nimport kotlin.math.ceil\nimport kotlin.math.exp\nimport kotlin.math.sqrt\n\n' +
  '// Generated from the Orbit website app/xbox-math.ts.\ninternal object WebsiteXboxMath {\n' +
  declarations.join('\n\n') + '\n}\n');
