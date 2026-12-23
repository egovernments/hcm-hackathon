import '../sampleJsonConfigs/closed_household.dart';
import '../sampleJsonConfigs/complaints.dart';
import '../sampleJsonConfigs/inventory_reports.dart';
import '../sampleJsonConfigs/manage_stock.dart';
import '../sampleJsonConfigs/permission_handler.dart';
import '../sampleJsonConfigs/polio_household_strategy.dart';
import '../sampleJsonConfigs/registration_bednet_flows.dart';
import '../sampleJsonConfigs/registration_smc_flows.dart';
import '../sampleJsonConfigs/stock_reconciliation.dart';

/// Flow configs bundled with the app, used when the server has published no
/// FormConfig for the selected project. Chosen by project type.
List<dynamic> localFlowSamplesFor(String? projectType) {
  final type = (projectType ?? '').toUpperCase();
  final dynamic delivery = type.contains('POLIO')
      ? samplePolioHouseholdStrategyFlows
      : type.contains('BEDNET') || type.contains('LLIN')
          ? sampleBednetFlows
          : sampleSMCFlows;
  return [
    permission_handler_config,
    delivery,
    sampleInventoryFlows,
    stockReconciliationFlows,
    inventoryReportFlows,
    sampleComplaintFlows,
    sampleCloseHouseholdFlows,
  ];
}
