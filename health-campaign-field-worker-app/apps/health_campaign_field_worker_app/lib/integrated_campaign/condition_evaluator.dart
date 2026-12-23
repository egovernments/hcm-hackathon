/// Evaluates the eligibility conditions of an integrated campaign, such as
/// `age>=3 && age<60`, `3<=age<60`, `memberCount>2 or gender=='FEMALE'`.
///
/// Supported: numbers, quoted text, variable names, parentheses, the
/// comparisons `< <= > >= == = !=`, chained comparisons (`3<=age<60`),
/// and the connectors `&& and || or`. Nothing else: no arithmetic and no
/// function calls. Plain Dart, with no Flutter imports.
library;

/// The condition is not valid text for this evaluator.
class ConditionSyntaxError implements Exception {
  const ConditionSyntaxError(this.message);

  final String message;

  @override
  String toString() => 'ConditionSyntaxError: $message';
}

/// The condition uses a variable that has no value for this person, for
/// example `age` when the date of birth was not recorded.
class MissingVariableError implements Exception {
  const MissingVariableError(this.variable);

  final String variable;

  @override
  String toString() => 'MissingVariableError: $variable';
}

class ConditionEvaluator {
  const ConditionEvaluator._();

  /// Whether [condition] holds for [variables].
  ///
  /// A null or blank condition is true. Throws [ConditionSyntaxError] for a
  /// malformed condition and [MissingVariableError] when a variable that is
  /// needed to decide has no value (null or absent).
  static bool evaluate(String? condition, Map<String, Object?> variables) {
    final text = condition?.trim() ?? '';
    if (text.isEmpty) return true;
    final parser = _Parser(_tokenize(text), variables);
    final result = parser.parseOr();
    parser.expectEnd();

    return result;
  }

  /// The variable names used in [condition]. Throws [ConditionSyntaxError]
  /// for a malformed condition, so it doubles as a syntax check.
  static Set<String> variablesIn(String? condition) {
    final text = condition?.trim() ?? '';
    if (text.isEmpty) return {};
    final tokens = _tokenize(text);
    // Parse once with every variable present to surface syntax errors.
    final names = tokens
        .where((t) => t.type == _TokenType.identifier)
        .map((t) => t.text)
        // `true` and `false` are values, not names of something recorded.
        .where((name) => !const {'true', 'false'}.contains(name.toLowerCase()))
        .toSet();
    final parser = _Parser(tokens, {for (final name in names) name: 0});
    parser.parseOr();
    parser.expectEnd();

    return names;
  }

  static List<_Token> _tokenize(String input) {
    final tokens = <_Token>[];
    var i = 0;
    while (i < input.length) {
      final ch = input[i];
      if (ch.trim().isEmpty) {
        i++;
        continue;
      }
      if (ch == '(' || ch == ')') {
        tokens.add(_Token(_TokenType.paren, ch));
        i++;
        continue;
      }
      final two = i + 1 < input.length ? input.substring(i, i + 2) : '';
      if (two == '&&' || two == '||') {
        tokens.add(_Token(_TokenType.logic, two == '&&' ? 'and' : 'or'));
        i += 2;
        continue;
      }
      if (two == '<=' || two == '>=' || two == '==' || two == '!=') {
        tokens.add(_Token(_TokenType.compare, two));
        i += 2;
        continue;
      }
      if (ch == '<' || ch == '>') {
        tokens.add(_Token(_TokenType.compare, ch));
        i++;
        continue;
      }
      if (ch == '=') {
        tokens.add(const _Token(_TokenType.compare, '=='));
        i++;
        continue;
      }
      if (ch == "'" || ch == '"') {
        final end = input.indexOf(ch, i + 1);
        if (end < 0) {
          throw const ConditionSyntaxError('Unclosed quote.');
        }
        tokens.add(_Token(_TokenType.text, input.substring(i + 1, end)));
        i = end + 1;
        continue;
      }
      if (_isDigit(ch) || (ch == '.' && _isDigitAt(input, i + 1))) {
        var j = i;
        while (j < input.length && (_isDigit(input[j]) || input[j] == '.')) {
          j++;
        }
        final number = input.substring(i, j);
        if (double.tryParse(number) == null) {
          throw ConditionSyntaxError('"$number" is not a number.');
        }
        tokens.add(_Token(_TokenType.number, number));
        i = j;
        continue;
      }
      if (ch == '-' && _isDigitAt(input, i + 1)) {
        var j = i + 1;
        while (j < input.length && (_isDigit(input[j]) || input[j] == '.')) {
          j++;
        }
        tokens.add(_Token(_TokenType.number, input.substring(i, j)));
        i = j;
        continue;
      }
      if (_isIdentifierStart(ch)) {
        var j = i;
        while (j < input.length && _isIdentifierPart(input[j])) {
          j++;
        }
        final word = input.substring(i, j);
        final lower = word.toLowerCase();
        if (lower == 'and' || lower == 'or') {
          tokens.add(_Token(_TokenType.logic, lower));
        } else {
          tokens.add(_Token(_TokenType.identifier, word));
        }
        i = j;
        continue;
      }
      throw ConditionSyntaxError('Unexpected character "$ch".');
    }

    return tokens;
  }

  static bool _isDigit(String ch) {
    final unit = ch.codeUnitAt(0);

    return unit >= 48 && unit <= 57;
  }

  static bool _isDigitAt(String input, int index) =>
      index < input.length && _isDigit(input[index]);

  static bool _isIdentifierStart(String ch) =>
      RegExp(r'[A-Za-z_]').hasMatch(ch);

  static bool _isIdentifierPart(String ch) =>
      RegExp(r'[A-Za-z0-9_.]').hasMatch(ch);
}

enum _TokenType { number, text, identifier, compare, logic, paren }

class _Token {
  const _Token(this.type, this.text);

  final _TokenType type;
  final String text;
}

class _Parser {
  _Parser(this._tokens, this._variables);

  final List<_Token> _tokens;
  final Map<String, Object?> _variables;
  int _position = 0;

  _Token? get _current =>
      _position < _tokens.length ? _tokens[_position] : null;

  void expectEnd() {
    final token = _current;
    if (token != null) {
      throw ConditionSyntaxError('Unexpected "${token.text}".');
    }
  }

  // `or` and `and` do not short-circuit on purpose: both sides are always
  // parsed. A missing variable on a side that cannot change the answer is
  // ignored, so `age<60 or memberCount>2` still decides when only one of
  // the two values is known.
  bool parseOr() {
    var left = _attempt(parseAnd);
    while (_current?.type == _TokenType.logic && _current!.text == 'or') {
      _position++;
      final right = _attempt(parseAnd);
      left = _combineOr(left, right);
    }

    return _resolve(left);
  }

  bool parseAnd() {
    var left = _attempt(_parseComparison);
    while (_current?.type == _TokenType.logic && _current!.text == 'and') {
      _position++;
      final right = _attempt(_parseComparison);
      left = _combineAnd(left, right);
    }

    return _resolve(left);
  }

  /// Runs [parse], turning a missing variable into a value so the caller can
  /// decide whether it matters. The tokens are still consumed, because a
  /// missing variable is only raised after its whole comparison is parsed.
  Object _attempt(bool Function() parse) {
    try {
      return parse();
    } on MissingVariableError catch (error) {
      return error;
    }
  }

  Object _combineOr(Object left, Object right) {
    if (left == true || right == true) return true;
    if (left is MissingVariableError) return left;
    if (right is MissingVariableError) return right;

    return false;
  }

  Object _combineAnd(Object left, Object right) {
    if (left == false || right == false) return false;
    if (left is MissingVariableError) return left;
    if (right is MissingVariableError) return right;

    return true;
  }

  bool _resolve(Object value) {
    if (value is MissingVariableError) throw value;

    return value as bool;
  }

  bool _parseComparison() {
    final first = _current;
    if (first?.type == _TokenType.paren && first!.text == '(') {
      // A parenthesised boolean group, unless it is followed by a
      // comparison operator (which this grammar does not support).
      _position++;
      final inner = _attempt(parseOr);
      final close = _current;
      if (close?.type != _TokenType.paren || close!.text != ')') {
        throw const ConditionSyntaxError('Missing ")".');
      }
      _position++;

      return _resolve(inner);
    }

    final operands = <_Operand>[_parseOperand()];
    final operators = <String>[];
    while (_current?.type == _TokenType.compare) {
      operators.add(_current!.text);
      _position++;
      operands.add(_parseOperand());
    }
    if (operators.isEmpty) {
      throw const ConditionSyntaxError(
        'Expected a comparison such as "age<60".',
      );
    }

    // Everything is parsed; only now may a missing variable be raised.
    var result = true;
    MissingVariableError? missing;
    for (var i = 0; i < operators.length; i++) {
      final left = operands[i];
      final right = operands[i + 1];
      if (left.missing != null || right.missing != null) {
        missing ??= MissingVariableError(left.missing ?? right.missing!);
        continue;
      }
      if (!_compare(left.value, operators[i], right.value)) result = false;
    }
    if (!result) return false;
    if (missing != null) throw missing;

    return true;
  }

  _Operand _parseOperand() {
    final token = _current;
    if (token == null) {
      throw const ConditionSyntaxError('The condition ends too early.');
    }
    _position++;
    switch (token.type) {
      case _TokenType.number:
        return _Operand(double.parse(token.text));
      case _TokenType.text:
        return _Operand(token.text);
      case _TokenType.identifier:
        final lower = token.text.toLowerCase();
        if (lower == 'true') return const _Operand(true);
        if (lower == 'false') return const _Operand(false);
        final value = _variables[token.text];
        if (value == null) return _Operand.missing(token.text);

        return _Operand(value);
      case _TokenType.compare:
      case _TokenType.logic:
      case _TokenType.paren:
        throw ConditionSyntaxError('Unexpected "${token.text}".');
    }
  }

  bool _compare(Object? left, String operator, Object? right) {
    final leftNumber = _asNumber(left);
    final rightNumber = _asNumber(right);
    if (leftNumber != null && rightNumber != null) {
      switch (operator) {
        case '<':
          return leftNumber < rightNumber;
        case '<=':
          return leftNumber <= rightNumber;
        case '>':
          return leftNumber > rightNumber;
        case '>=':
          return leftNumber >= rightNumber;
        case '==':
          return leftNumber == rightNumber;
        case '!=':
          return leftNumber != rightNumber;
      }
    }

    final leftText = left.toString().toUpperCase();
    final rightText = right.toString().toUpperCase();
    switch (operator) {
      case '==':
        return leftText == rightText;
      case '!=':
        return leftText != rightText;
      default:
        throw ConditionSyntaxError(
          'Cannot compare "$left" and "$right" with "$operator".',
        );
    }
  }

  double? _asNumber(Object? value) {
    if (value is num) return value.toDouble();
    if (value is bool) return null;
    if (value is String) return double.tryParse(value.trim());

    return null;
  }
}

class _Operand {
  const _Operand(this.value) : missing = null;

  const _Operand.missing(String name)
      : value = null,
        missing = name;

  final Object? value;

  /// Name of the variable that had no value, when this operand is one.
  final String? missing;
}
