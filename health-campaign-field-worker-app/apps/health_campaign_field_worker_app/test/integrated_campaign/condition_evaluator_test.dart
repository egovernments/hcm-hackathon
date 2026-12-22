import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/condition_evaluator.dart';

void main() {
  yesNoValuesAreNotVariables();

  bool eval(String? condition, [Map<String, Object?> vars = const {}]) =>
      ConditionEvaluator.evaluate(condition, vars);

  group('simple comparisons', () {
    test('blank or null condition is true', () {
      expect(eval(null), isTrue);
      expect(eval('   '), isTrue);
    });

    test('each operator', () {
      expect(eval('age<60', {'age': 59}), isTrue);
      expect(eval('age<60', {'age': 60}), isFalse);
      expect(eval('age<=60', {'age': 60}), isTrue);
      expect(eval('age>3', {'age': 3}), isFalse);
      expect(eval('age>=3', {'age': 3}), isTrue);
      expect(eval('age==12', {'age': 12}), isTrue);
      expect(eval('age=12', {'age': 12}), isTrue);
      expect(eval('age!=12', {'age': 12}), isFalse);
    });

    test('number on the left', () {
      expect(eval('3<=age', {'age': 3}), isTrue);
      expect(eval('3<age', {'age': 3}), isFalse);
    });

    test('decimals and whitespace', () {
      expect(eval('  age  >=  2.5 ', {'age': 2.5}), isTrue);
      expect(eval('age>=2.5', {'age': 2}), isFalse);
    });

    test('numeric text values compare as numbers', () {
      expect(eval('memberCount>=10', {'memberCount': '9'}), isFalse);
      expect(eval('memberCount>=10', {'memberCount': '10'}), isTrue);
    });
  });

  group('connectors', () {
    test('&& and the word "and"', () {
      expect(eval('age>=3 && age<60', {'age': 3}), isTrue);
      expect(eval('age>=3 && age<60', {'age': 60}), isFalse);
      expect(eval('age>=3 and age<60', {'age': 59}), isTrue);
      expect(eval('age>=3 AND age<60', {'age': 2}), isFalse);
    });

    test('|| and the word "or"', () {
      expect(eval('age<3 || age>=60', {'age': 70}), isTrue);
      expect(eval('age<3 or age>=60', {'age': 30}), isFalse);
    });

    test('"and" binds tighter than "or"', () {
      // true or (false and false)
      expect(
        eval('age<60 or age>100 and memberCount>9',
            {'age': 5, 'memberCount': 1}),
        isTrue,
      );
    });

    test('parentheses change grouping', () {
      expect(
        eval('(age<60 or age>100) and memberCount>9',
            {'age': 5, 'memberCount': 1}),
        isFalse,
      );
    });
  });

  group('chained comparisons', () {
    test('3<=age<60 means both hold', () {
      expect(eval('3<=age<60', {'age': 3}), isTrue);
      expect(eval('3<=age<60', {'age': 59}), isTrue);
      expect(eval('3<=age<60', {'age': 60}), isFalse);
      expect(eval('3<=age<60', {'age': 2}), isFalse);
    });
  });

  group('text', () {
    test('quoted text compares without regard to case', () {
      expect(eval("gender=='FEMALE'", {'gender': 'female'}), isTrue);
      expect(eval('gender=="MALE"', {'gender': 'FEMALE'}), isFalse);
      expect(eval("gender!='MALE'", {'gender': 'FEMALE'}), isTrue);
    });

    test('ordering text is a syntax error', () {
      expect(
        () => eval("gender<'MALE'", {'gender': 'FEMALE'}),
        throwsA(isA<ConditionSyntaxError>()),
      );
    });
  });

  group('missing values', () {
    test('a needed variable without a value is reported', () {
      expect(
        () => eval('age<60', {'memberCount': 4}),
        throwsA(isA<MissingVariableError>()
            .having((e) => e.variable, 'variable', 'age')),
      );
      expect(
        () => eval('age<60', {'age': null}),
        throwsA(isA<MissingVariableError>()),
      );
    });

    test('a missing variable is ignored when it cannot change the answer',
        () {
      expect(eval('age<60 or memberCount>2', {'memberCount': 5}), isTrue);
      expect(eval('age<60 and memberCount>2', {'memberCount': 1}), isFalse);
    });

    test('a missing variable is reported when the answer depends on it', () {
      expect(
        () => eval('age<60 or memberCount>2', {'memberCount': 1}),
        throwsA(isA<MissingVariableError>()),
      );
      expect(
        () => eval('age<60 and memberCount>2', {'memberCount': 5}),
        throwsA(isA<MissingVariableError>()),
      );
    });

    test('in a chain, a false link decides even if another is unknown', () {
      expect(eval('3<=memberCount<age', {'memberCount': 1}), isFalse);
    });
  });

  group('syntax errors', () {
    for (final bad in [
      'age<',
      '<60',
      'age',
      'age<60 &&',
      '(age<60',
      'age<60)',
      'age # 3',
      "gender=='FEMALE",
      'age<60 age>3',
      '1.2.3<age',
    ]) {
      test('"$bad" is rejected', () {
        expect(
          () => eval(bad, {'age': 5, 'gender': 'FEMALE'}),
          throwsA(isA<ConditionSyntaxError>()),
        );
      });
    }
  });

  group('variablesIn', () {
    test('lists the names used', () {
      expect(
        ConditionEvaluator.variablesIn(
            "3<=age<60 and (memberCount>2 or gender=='FEMALE')"),
        {'age', 'memberCount', 'gender'},
      );
      expect(ConditionEvaluator.variablesIn(null), isEmpty);
    });

    test('rejects a malformed condition', () {
      expect(
        () => ConditionEvaluator.variablesIn('age<<3'),
        throwsA(isA<ConditionSyntaxError>()),
      );
    });
  });
}

// Kept apart from the groups above: found when rules began to use yes/no
// registration answers.
void yesNoValuesAreNotVariables() {
  test('true and false are values, not variables', () {
    expect(
      ConditionEvaluator.variablesIn("gender=='FEMALE' && pregnant==TRUE"),
      {'gender', 'pregnant'},
    );
  });
}
