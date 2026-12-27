import ts from 'typescript'

export function hasNativeButtonRoot(filePath: string, text: string, componentName: string): boolean {
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest)

  function returnsButton(body: ts.ConciseBody | undefined): boolean {
    let root = body && (ts.isBlock(body)
      ? body.statements.find(ts.isReturnStatement)?.expression
      : body)
    while (root && ts.isParenthesizedExpression(root)) root = root.expression
    if (!root) return false
    const tag = ts.isJsxElement(root)
      ? root.openingElement.tagName
      : ts.isJsxSelfClosingElement(root) ? root.tagName : undefined
    return !!tag && ts.isIdentifier(tag) && tag.text === 'button'
  }

  return source.statements.some(statement => {
    if (ts.isFunctionDeclaration(statement)) {
      return (statement.name?.text === componentName ||
        statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)) &&
        returnsButton(statement.body)
    }
    if (!ts.isVariableStatement(statement)) return false
    return statement.declarationList.declarations.some(({ name, initializer }) =>
      ts.isIdentifier(name) && name.text === componentName && !!initializer &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
      returnsButton(initializer.body)
    )
  })
}

export function hasReactComponentExport(filePath: string, text: string): boolean {
  const source = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest)
  const reactBindings = new Map<string, string>()
  const localValues = new Map<string, ts.Node>()

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === 'react' && statement.importClause && !statement.importClause.isTypeOnly) {
      const { name, namedBindings } = statement.importClause
      if (name) reactBindings.set(name.text, 'React')
      if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        reactBindings.set(namedBindings.name.text, 'React')
      } else if (namedBindings) {
        for (const binding of namedBindings.elements) {
          if (!binding.isTypeOnly) {
            reactBindings.set(binding.name.text, binding.propertyName?.text ?? binding.name.text)
          }
        }
      }
    }
    if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name) {
      localValues.set(statement.name.text, statement)
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          localValues.set(declaration.name.text, declaration.initializer)
        }
      }
    }
  }

  function reactMember(node: ts.Expression): string | undefined {
    if (ts.isIdentifier(node)) return reactBindings.get(node.text)
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
        reactBindings.get(node.expression.text) === 'React') {
      return node.name.text
    }
  }

  function rendersReactElement(node: ts.Expression): boolean {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      return rendersReactElement(node.expression)
    }
    if (ts.isConditionalExpression(node)) {
      return rendersReactElement(node.whenTrue) || rendersReactElement(node.whenFalse)
    }
    if (ts.isBinaryExpression(node)) {
      switch (node.operatorToken.kind) {
        case ts.SyntaxKind.AmpersandAmpersandToken:
          return rendersReactElement(node.right)
        case ts.SyntaxKind.BarBarToken:
        case ts.SyntaxKind.QuestionQuestionToken:
          return rendersReactElement(node.left) || rendersReactElement(node.right)
      }
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.some(rendersReactElement)
    return ts.isCallExpression(node) && reactMember(node.expression) === 'createElement'
  }

  function returnsReactElement(node: ts.Node): boolean {
    if (ts.isReturnStatement(node)) return !!node.expression && rendersReactElement(node.expression)
    if (ts.isFunctionLike(node)) return false
    return ts.forEachChild(node, returnsReactElement) ?? false
  }

  function isComponentValue(node: ts.Node, seen = new Set<ts.Node>()): boolean {
    if (seen.has(node)) return false
    seen.add(node)

    if (ts.isIdentifier(node)) {
      const value = localValues.get(node.text)
      return !!value && isComponentValue(value, seen)
    }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      return isComponentValue(node.expression, seen)
    }
    if (ts.isCallExpression(node)) {
      const wrapper = reactMember(node.expression)
      return (wrapper === 'memo' || wrapper === 'forwardRef') &&
        !!node.arguments[0] && isComponentValue(node.arguments[0], seen)
    }
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
      return !!node.body && (ts.isBlock(node.body) ? returnsReactElement(node.body) : rendersReactElement(node.body))
    }
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      return node.heritageClauses?.some(clause => clause.token === ts.SyntaxKind.ExtendsKeyword &&
        clause.types.some(base => {
          const member = reactMember(base.expression)
          return member === 'Component' || member === 'PureComponent'
        })) ?? false
    }
    return false
  }

  const isComponentName = (name: string) => name === 'default' || /^[A-Z]/.test(name)

  return source.statements.some(statement => {
    if (ts.isExportAssignment(statement)) return !statement.isExportEquals && isComponentValue(statement.expression)
    if (ts.isExportDeclaration(statement)) {
      return !statement.isTypeOnly && !statement.moduleSpecifier &&
        !!statement.exportClause && ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.some(binding =>
          !binding.isTypeOnly && isComponentName(binding.name.text) &&
          isComponentValue(binding.propertyName ?? binding.name)
        )
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined
    if (!modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) return false
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some(declaration =>
        ts.isIdentifier(declaration.name) && isComponentName(declaration.name.text) &&
        !!declaration.initializer && isComponentValue(declaration.initializer)
      )
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      const isDefault = modifiers.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)
      return (isDefault || (!!statement.name && isComponentName(statement.name.text))) && isComponentValue(statement)
    }
    return false
  })
}
