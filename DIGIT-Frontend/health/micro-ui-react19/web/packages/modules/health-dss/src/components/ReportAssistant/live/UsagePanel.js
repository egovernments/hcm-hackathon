import React, { useCallback, useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { RA } from "../../../configs/reportAssistant/keys";
import useLoad from "../../../hooks/reportAssistant/useLoad";
import { usageKeyLabel, usageTotals } from "../../../services/reportAssistant/usage";
import ErrorNote from "./ErrorNote";

const GROUPS = [
  { code: "USER", label: RA.AI_GROUP_USER },
  { code: "DAY", label: RA.AI_GROUP_DAY },
  { code: "MODEL", label: RA.AI_GROUP_MODEL },
  { code: "TASK", label: RA.AI_GROUP_TASK },
];
const PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/** Model calls, tokens and estimated cost of the last 30 days, for audit roles. */
const UsagePanel = ({ client, context, me }) => {
  const { t, i18n } = useTranslation();
  const [groupBy, setGroupBy] = useState("USER");
  const { tenantId, contextId } = context;
  const { data, error, loading, reload } = useLoad(
    useCallback(
      () => client.usage({ tenantId, contextId, groupBy, from: new Date(Date.now() - PERIOD_MS).toISOString() }),
      [client, tenantId, contextId, groupBy],
    ),
  );
  const rows = data?.items || [];
  const totals = usageTotals(rows);
  const locale = (i18n.language || "en_IN").replace("_", "-");
  const count = (value) => value.toLocaleString(locale);
  const cost = (value) => `USD ${value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const columns = [
    [RA.AI_CALLS, (row) => count(row.calls)],
    [RA.AI_TOKENS, (row) => count(row.inputTokens + row.outputTokens)],
    [RA.AI_CACHE_TOKENS, (row) => count(row.cacheReadTokens + row.cacheWriteTokens)],
    [RA.AI_COST, (row) => cost(row.costEstimate)],
    [RA.AI_FAILED, (row) => count(row.failedCalls)],
    [RA.AI_FALLBACK, (row) => count(row.fallbackCalls)],
    [RA.AI_REFUSED, (row) => count(row.refusedCalls || 0)],
  ];
  const groupLabel = t(GROUPS.find((group) => group.code === groupBy).label);
  const title = t(RA.TAB_AI_USAGE);
  const figures = [
    [RA.AI_COST, cost(totals.costEstimate)],
    [RA.AI_CALLS, count(totals.calls)],
    [RA.AI_TOKENS, count(totals.inputTokens + totals.outputTokens)],
    [RA.AI_FAILED_REFUSED, count(totals.failedCalls + totals.refusedCalls)],
  ];

  return (
    <section className="ra-usage-panel" aria-label={title}>
      <div className="ra-toolbar">
        <div className="ra-segments">
          {GROUPS.map((group) => (
            <button key={group.code} type="button" aria-pressed={groupBy === group.code} onClick={() => setGroupBy(group.code)}>
              {t(group.label)}
            </button>
          ))}
        </div>
        <p className="ra-note">{t(RA.AI_LAST_30_DAYS)}</p>
      </div>
      {loading && <p role="status">{t(RA.LOADING)}</p>}
      <ErrorNote error={error} onRetry={reload} />
      {data && !rows.length && <p className="ra-empty">{t(RA.AI_EMPTY)}</p>}
      {rows.length > 0 && (
        <>
          <dl className="ra-usage-figures">
            {figures.map(([label, value]) => (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {data.totalCount > rows.length && <p className="ra-note">{t(RA.AI_SHOWN_ONLY)}</p>}
          <div className="ra-usage-scroll" role="region" aria-label={title} tabIndex={0}>
            <table className="ra-jobs ra-usage" aria-label={`${title}: ${groupLabel}`}>
              <thead>
                <tr>
                  <th scope="col">{groupLabel}</th>
                  {columns.map(([label]) => (
                    <th key={label} scope="col">
                      {t(label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key}>
                    <td data-label={groupLabel}>
                      <strong>{usageKeyLabel(groupBy, row.key, { me, t, locale })}</strong>
                    </td>
                    {columns.map(([label, show]) => (
                      <td key={label} data-label={t(label)}>
                        {show(row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t(RA.AI_TOTAL)}</th>
                  {columns.map(([label, show]) => (
                    <td key={label} data-label={t(label)}>
                      {show(totals)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
      <p className="ra-note">{t(RA.AI_NOTE)}</p>
    </section>
  );
};

UsagePanel.propTypes = {
  client: PropTypes.shape({ usage: PropTypes.func }).isRequired,
  context: PropTypes.shape({ tenantId: PropTypes.string, contextId: PropTypes.string }).isRequired,
  me: PropTypes.string,
};

export default UsagePanel;
