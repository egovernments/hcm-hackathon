import React, { useState } from "react";
import PropTypes from "prop-types";
import { useTranslation } from "react-i18next";
import { Button, TextInput } from "@egovernments/digit-ui-components";
import { RA } from "../../../configs/reportAssistant/keys";
import { shareLines } from "../../../services/reportAssistant/people";
import ErrorNote from "./ErrorNote";

/**
 * Sends a finished report to colleagues, named by their employee codes. It stays open until everyone
 * has it, with the codes that still need attention.
 */
const ShareForm = ({ name, onShare, onClose }) => {
  const { t } = useTranslation();
  const [codes, setCodes] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [result, setResult] = useState(null);
  const wanted = codes
    .split(",")
    .map((code) => code.trim())
    .filter(Boolean);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    setResult(null);
    try {
      const answer = await onShare(wanted);
      setResult(answer);
      setCodes([...answer.failed, ...answer.unknown].join(", "));
    } catch (error) {
      setFailure(error);
    }
    setBusy(false);
  };

  return (
    <form className="ra-panel ra-row" onSubmit={submit} aria-label={t(RA.SHARE)}>
      <strong>
        {t(RA.SHARE)}: {name}
      </strong>
      <TextInput
        id="share-codes"
        name="share-codes"
        aria-label={t(RA.SHARE_CODES)}
        placeholder={t(RA.SHARE_CODES)}
        value={codes}
        onChange={(event) => setCodes(event.target.value)}
      />
      <Button variation="primary" size="medium" type="submit" label={t(RA.SEND)} isDisabled={busy || !wanted.length} />
      <Button variation="secondary" size="medium" label={t(RA.CLOSE)} onClick={onClose} />
      <div role="status">
        {result && shareLines(result, t).map((line) => <p key={line}>{line}</p>)}
      </div>
      <ErrorNote error={failure} />
    </form>
  );
};

ShareForm.propTypes = { name: PropTypes.string.isRequired, onShare: PropTypes.func.isRequired, onClose: PropTypes.func.isRequired };

export default ShareForm;
