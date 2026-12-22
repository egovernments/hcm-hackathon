import 'package:digit_data_model/data_model.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../blocs/project/project.dart';
import '../utils/environment_config.dart';
import '../utils/extensions/extensions.dart';
import 'integrated_config_store.dart';
import 'integrated_data.dart';
import 'integrated_service.dart';
import 'integrated_strings.dart';
import 'pages/integrated_village_page.dart';

/// Connects the integrated-visit screens to the running app: the selected
/// project and village, the logged-in user and the device database.
class IntegratedCampaignEntry {
  IntegratedCampaignEntry._();

  /// True when the selected project has integrated settings on this device.
  static bool isAvailable(BuildContext context) {
    final projectId = context.read<ProjectBloc>().state.selectedProject?.id;
    if (projectId == null) return false;
    final stored = IntegratedConfigStore.cached(projectId);

    return stored != null && stored.config.interventions.isNotEmpty;
  }

  /// Reads the selected project's stored settings into memory.
  static Future<void> loadForSelectedProject(BuildContext context) async {
    final projectId = context.read<ProjectBloc>().state.selectedProject?.id;
    if (projectId != null) await IntegratedConfigStore.load(projectId);
  }

  /// The areas above [boundary], nearest first, read from its path
  /// (`COUNTRY.DISTRICT.VILLAGE`). A setting made on a district then applies
  /// to its villages.
  static List<String> ancestorsOf(BoundaryModel boundary) {
    final code = boundary.code;
    final parts = (boundary.materializedPath ?? '')
        .split('.')
        .where((part) => part.isNotEmpty && part != code)
        .toList();

    return parts.reversed.toList();
  }

  /// Opens the village screen for the village selected in [context].
  static Future<void> open(
    BuildContext context, {
    IntegratedStrings strings = const IntegratedStrings(),
    Future<void> Function(BuildContext context)? onRegisterNew,
  }) async {
    final project = context.selectedProject;
    final stored = IntegratedConfigStore.cached(project.id) ??
        await IntegratedConfigStore.load(project.id);
    if (!context.mounted) return;
    if (stored == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(strings('INTEGRATED_NO_SETTINGS'))),
      );

      return;
    }

    final boundary = context.boundary;
    final service = IntegratedVisitService(
      config: stored.config,
      data: LocalIntegratedDataSource(
        households: context
            .read<LocalRepository<HouseholdModel, HouseholdSearchModel>>(),
        members: context.read<
            LocalRepository<HouseholdMemberModel,
                HouseholdMemberSearchModel>>(),
        individualRepository: context
            .read<LocalRepository<IndividualModel, IndividualSearchModel>>(),
        enrolmentRepository: context.read<
            LocalRepository<ProjectBeneficiaryModel,
                ProjectBeneficiarySearchModel>>(),
        taskRepository:
            context.read<LocalRepository<TaskModel, TaskSearchModel>>(),
      ),
      context: IntegratedContext(
        projectId: project.id,
        tenantId: project.tenantId ?? envConfig.variables.tenantId,
        userUuid: context.loggedInUserUuid,
        beneficiaryType: context.beneficiaryType,
        boundaryCode: boundary.code ?? '',
        boundaryName: boundary.name ?? boundary.code,
        ancestorBoundaryCodes: ancestorsOf(boundary),
      ),
    );

    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => IntegratedVillagePage(
          service: service,
          strings: strings,
          settingsSavedAt: stored.savedAt,
          onRegisterNew: onRegisterNew,
        ),
      ),
    );
  }
}
