// Eligibility can read extra answers recorded at registration, such as
// "pregnant", next to the built-in age, gender and member count.
import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_service.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/visit_planner.dart';

import 'fixtures.dart';

void main() {
  final config = IntegratedCampaignConfig.parse([
    {
      'code': 'IFA',
      'name': 'Iron tablets',
      'beneficiaryType': 'INDIVIDUAL',
      'doseCriteria': [
        {
          'condition': "gender=='FEMALE' && pregnant==true",
          'ProductVariants': [
            {'productVariantId': 'PVAR-IFA', 'name': 'Iron', 'quantity': 30},
          ],
        },
      ],
    },
  ]).config!;
  final planner = VisitPlanner(config);

  VisitLineStatus statusFor(VisitPerson person) => planner
      .plan(
        household: VisitHousehold(id: 'HH', members: [person]),
        now: dec22,
        deliveries: const [],
      )
      .single
      .status;

  test('a pregnant woman is eligible', () {
    expect(
      statusFor(const VisitPerson(
        id: 'A',
        name: 'A',
        gender: 'FEMALE',
        attributes: {'pregnant': 'true'},
      )),
      VisitLineStatus.due,
    );
  });

  test('a woman who is not pregnant is not', () {
    expect(
      statusFor(const VisitPerson(
        id: 'A',
        name: 'A',
        gender: 'FEMALE',
        attributes: {'pregnant': 'false'},
      )),
      VisitLineStatus.notEligible,
    );
  });

  test('a man is not eligible even when the answer is missing', () {
    expect(
      statusFor(const VisitPerson(id: 'A', name: 'A', gender: 'MALE')),
      VisitLineStatus.notEligible,
    );
  });

  test('a woman with no answer is flagged instead of guessed', () {
    final line = planner.plan(
      household: const VisitHousehold(
        id: 'HH',
        members: [VisitPerson(id: 'A', name: 'A', gender: 'FEMALE')],
      ),
      now: dec22,
      deliveries: const [],
    ).single;

    expect(line.status, VisitLineStatus.needsInfo);
    expect(line.missingInfo, 'pregnant');
  });

  test('an answer cannot replace a built-in value', () {
    expect(
      statusFor(const VisitPerson(
        id: 'A',
        name: 'A',
        gender: 'MALE',
        attributes: {'gender': 'FEMALE', 'pregnant': 'true'},
      )),
      VisitLineStatus.notEligible,
    );
  });

  test('answers are read from the individual\'s additional fields', () {
    final person = IntegratedVisitService.personFromIndividual(
      IndividualModel(
        clientReferenceId: 'A',
        gender: Gender.female,
        additionalFields: IndividualAdditionalFields(
          version: 1,
          fields: [const AdditionalField('pregnant', 'true')],
        ),
      ),
    );

    expect(person.attributes, {'pregnant': 'true'});
    expect(statusFor(person), VisitLineStatus.due);
  });

  test('the settings check accepts declared answers only', () {
    expect(planner.checkConditions(), hasLength(1));
    expect(
      planner.checkConditions(registrationAnswers: const {'pregnant'}),
      isEmpty,
    );
  });
}
