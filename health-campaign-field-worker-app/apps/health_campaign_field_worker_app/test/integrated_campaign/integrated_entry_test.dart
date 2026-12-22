import 'package:digit_data_model/data_model.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_entry.dart';

void main() {
  group('areas above a village', () {
    test('nearest first, without the village itself', () {
      expect(
        IntegratedCampaignEntry.ancestorsOf(BoundaryModel(
          code: 'RAMPUR',
          materializedPath: 'COUNTRY.PROVINCE.DISTRICT.RAMPUR',
        )),
        ['DISTRICT', 'PROVINCE', 'COUNTRY'],
      );
    });

    test('no path gives no areas', () {
      expect(
        IntegratedCampaignEntry.ancestorsOf(BoundaryModel(code: 'RAMPUR')),
        isEmpty,
      );
      expect(
        IntegratedCampaignEntry.ancestorsOf(
            BoundaryModel(code: 'RAMPUR', materializedPath: 'RAMPUR')),
        isEmpty,
      );
    });
  });
}
