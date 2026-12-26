const fs = require('node:fs');
const path = require('node:path');
const [inputPath] = process.argv.slice(2).filter(argument => argument !== '--check');
const inputs = path.resolve(inputPath || path.join(__dirname, '../../shared-app-inputs'));
const ts = require(path.join(inputs, 'node_modules/typescript'));
// Each shared core becomes a Kotlin object in both native trees.
const cores = [
  ['falling-lines-core.ts', 'LinuxFallingLines', 'shared-app-inputs/app/falling-lines-core.ts'],
  ['oscilloscope-core.ts', 'OrbitScopeCore', 'shared-app-inputs/app/oscilloscope-core.ts'],
  ['reactive-graphics-core.ts', 'OrbitReactiveCore', 'shared-app-inputs/app/reactive-graphics-core.ts'],
];
const trees = ['../app/src/main/java/com/example/orbittv', '../../fire-tv/app/src/main/java/com/example/orbittv']
  .map(tree => path.resolve(__dirname, tree));
const linux = path.resolve(__dirname, '../../linux-release/work/orbit-about-website/.sites-checkout/app');
const check = process.argv.includes('--check');
function sync(target, generated) {
  if (!check) return fs.writeFileSync(target, generated);
  if (!fs.existsSync(target) || !fs.lstatSync(target).isFile() || fs.readFileSync(target, 'utf8') !== generated) {
    throw Error(path.relative(path.resolve(__dirname, '../..'), target) + ' is out of sync with shared-app-inputs');
  }
}

// Export real files so a standalone Linux source archive needs no external links.
for (const file of [...cores.map(([name]) => name), 'strands-core.ts', 'strands-visual.ts']) {
  sync(path.join(linux, file), fs.readFileSync(path.join(inputs, 'app', file), 'utf8'));
}

// Android/TV package the canonical shader directly. Keep the independent
// Linux release tree byte-identical when exporting and in --check mode.
const shader = 'public/visuals/dimension-scenes.glsl';
sync(path.resolve(linux, '..', shader), fs.readFileSync(path.join(inputs, shader), 'utf8'));

let source;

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

function generate(file, object, origin) {
  source = ts.createSourceFile(file, fs.readFileSync(path.join(inputs, 'app', file), 'utf8'), ts.ScriptTarget.Latest, true);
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

  return 'package com.example.orbittv\n\n// Generated from ' + origin + ' by scripts/sync-visualizer-core.cjs.\n' +
    'internal object ' + object + ' {\n' + declarations.join('\n\n') + '\n}\n';
}

for (const [file, object, origin] of cores) {
  const generated = generate(file, object, origin);
  for (const tree of trees) {
    sync(path.join(tree, object + '.kt'), generated);
  }
}
