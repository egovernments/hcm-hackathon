import 'dart:convert';

import 'package:health_campaign_field_worker_app/integrated_campaign/integrated_config.dart';

/// 22 Dec 2026, mid-morning.
final dec22 = DateTime(2026, 12, 22, 10);

/// 22 Jan 2027, the day SMC delivery opens in Rampur.
final jan22 = DateTime(2027, 1, 22, 9);

/// The example used throughout: four interventions in one campaign.
///
/// Rampur: Polio and Bed nets register + deliver, SMC register only until
/// 22 Jan, Vitamin A not active. Sitapur: everything but Bed nets.
/// Devgaon: only Bed nets.
/// Goes through a JSON round trip so the maps are typed like a real
/// downloaded payload, and every caller gets its own copy to change.
Map<String, dynamic> sampleConfigJson() =>
    jsonDecode(jsonEncode(_sampleConfig)) as Map<String, dynamic>;

const _sampleConfig = {
      'version': 1,
      'interventions': [
        {
          'code': 'POLIO',
          'name': 'Polio',
          'target': 'INDIVIDUAL',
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
          'target': 'INDIVIDUAL',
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
          'target': 'HOUSEHOLD',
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
        {
          'code': 'VITA',
          'name': 'Vitamin A',
          'target': 'INDIVIDUAL',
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
      ],
      'defaults': {
        'POLIO': {'mode': 'REGISTER_AND_DELIVER'},
      },
      'villages': {
        'RAMPUR': {
          'SMC': {'mode': 'REGISTER_ONLY', 'deliverFrom': '2027-01-22'},
          'BEDNET': {'mode': 'REGISTER_AND_DELIVER'},
          'VITA': {'mode': 'NOT_ACTIVE'},
        },
        'SITAPUR': {
          'SMC': 'REGISTER_AND_DELIVER',
          'BEDNET': {'mode': 'NOT_ACTIVE'},
          'VITA': {'mode': 'REGISTER_AND_DELIVER'},
        },
        'DEVGAON': {
          'POLIO': {'mode': 'NOT_ACTIVE'},
          'BEDNET': {'mode': 'REGISTER_AND_DELIVER'},
        },
      },
    };

IntegratedCampaignConfig sampleConfig() =>
    IntegratedCampaignConfig.parse(sampleConfigJson()).config!;
