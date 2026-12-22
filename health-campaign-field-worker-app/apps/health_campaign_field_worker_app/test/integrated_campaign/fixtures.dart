import 'dart:convert';

import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';

/// 22 Dec 2026, mid-morning.
final dec22 = DateTime(2026, 12, 22, 10);

/// 22 Jan 2027, the day SMC delivery starts in Rampur.
final jan22 = DateTime(2027, 1, 22, 9);

/// 5 Apr 2027, after every delivery has ended.
final apr5 = DateTime(2027, 4, 5, 10);

/// `additionalDetails.interventions` of the Rampur project, the example used
/// throughout: Polio and Bed nets are delivered from 1 Dec, SMC from 22 Jan,
/// and everything ends on 31 Mar. Vitamin A is not in the list, so it does
/// not exist in Rampur.
///
/// Polio's dates are numbers and the others are text, the two forms the app
/// accepts. Goes through a JSON round trip so the maps are typed like a real
/// downloaded payload, and every caller gets its own copy to change.
List<dynamic> sampleConfigJson() => jsonDecode(jsonEncode([
      {
        'code': 'POLIO',
        'name': 'Polio',
        'beneficiaryType': 'INDIVIDUAL',
        'startDate': DateTime(2026, 12, 1).millisecondsSinceEpoch,
        'endDate': DateTime(2027, 3, 31, 23, 59, 59).millisecondsSinceEpoch,
        'doseCriteria': [
          {
            'condition': 'age<60',
            'ProductVariants': [
              {'productVariantId': 'PVAR-OPV', 'name': 'OPV', 'quantity': 1},
            ],
          },
        ],
      },
      {
        'code': 'SMC',
        'name': 'SMC',
        'beneficiaryType': 'INDIVIDUAL',
        'startDate': '2027-01-22',
        'endDate': '2027-03-31',
        'doseCriteria': [
          {
            'condition': '3<=age<12',
            'ProductVariants': [
              {
                'productVariantId': 'PVAR-SPAQ-75',
                'name': 'SPAQ 75mg',
                'quantity': 1,
              },
            ],
          },
          {
            'condition': '12<=age<60',
            'ProductVariants': [
              {
                'productVariantId': 'PVAR-SPAQ-150',
                'name': 'SPAQ 150mg',
                'quantity': 1,
              },
            ],
          },
        ],
      },
      {
        'code': 'BEDNET',
        'name': 'Bed nets',
        'beneficiaryType': 'HOUSEHOLD',
        'startDate': '2026-12-01',
        'endDate': '2027-03-31',
        'doseCriteria': [
          {
            'condition': 'memberCount>=1',
            'perMembers': 2,
            'ProductVariants': [
              {'productVariantId': 'PVAR-NET', 'name': 'Net', 'quantity': 1},
            ],
          },
        ],
      },
    ])) as List<dynamic>;

IntegratedCampaignConfig sampleConfig() =>
    IntegratedCampaignConfig.parse(sampleConfigJson()).config!;

/// The Madhopur project of the same campaign: Polio as in Rampur, Vitamin A
/// instead of Bed nets, and no SMC.
List<dynamic> madhopurConfigJson() => jsonDecode(jsonEncode([
      sampleConfigJson().first,
      {
        'code': 'VITA',
        'name': 'Vitamin A',
        'beneficiaryType': 'INDIVIDUAL',
        'startDate': '2026-12-01',
        'endDate': '2027-03-31',
        'doseCriteria': [
          {
            'condition': 'age>=6 && age<60',
            'ProductVariants': [
              {
                'productVariantId': 'PVAR-VITA',
                'name': 'Vitamin A capsule',
                'quantity': 1,
              },
            ],
          },
        ],
      },
    ])) as List<dynamic>;
