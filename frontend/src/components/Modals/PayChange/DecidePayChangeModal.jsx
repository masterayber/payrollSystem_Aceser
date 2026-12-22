import { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import API from "../../../api";
import { refusalText } from "../../../utils/feedback";
import {
  MAX_PAY_TEXT,
  PAY_ACTIONS,
  PAY_TEXT,
  canConfirm,
  decideBody,
  decideUrl,
  payDoneMessage,
  payWindow,
  returnFormStart,
} from "../../../utils/payChange";
import "../Modal.css";
import "../../../styles/UserCSS/Approvals.css";

// The window that decides a pay change on the Approvals page (PR C4): Approve, Reject or
// Change and return. It shows the figures (the amount, the dates, the 13th month
// effect), then:
// - Approve: no note (decided f); Cancel and Approve
// - Reject: a required Reason; the red Reject stays greyed until one is typed (decided g)
// - Change and return: New basic pay and Effectivity date filled with the sent figures
//   (the date read-only for a first basic salary), and a required Note; Cancel and
//   "Return to the requester" (decided h)
// It saves the decision itself, with the round and step the card showed. After a save,
// `onDecided(message)` gets the server's message. A refusal of Approve or Reject closes
// the window through `onRefused(message, reachedServer)`, for the page's red box; a
// refusal of Change and return shows in red inside the form, so the typed figures stay
// (decided i). `onClose(refused)` says whether the server refused something meanwhile,
// so the page can reload the list.
const DecidePayChangeModal = ({
  action,
  request,
  onClose,
  onDecided,
  onRefused,
}) => {
  const lines = payWindow(action, request);
  const isReturn = action === PAY_ACTIONS.RETURN;
  const isReject = action === PAY_ACTIONS.REJECT;

  const [form, setForm] = useState(() => ({
    ...returnFormStart(request),
    reason: "",
  }));
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const refused = useRef(false);

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  // A refusal shown in the form clears as soon as a field is changed.
  const setField = (field) => (event) => {
    setFormError("");
    setForm((prev) => ({ ...prev, [field]: event.target.value }));
  };

  const ready = canConfirm(action, form) && !isSaving;

  const handleConfirm = async () => {
    if (!ready) return;
    setIsSaving(true);
    setFormError("");
    try {
      const { data } = await API.patch(
        decideUrl(action, request),
        decideBody(action, request, form),
      );
      onDecided(payDoneMessage(data));
    } catch (err) {
      console.error("Failed to save the pay change decision:", err);
      const message = refusalText(err, PAY_TEXT.decideFailed);
      if (isReturn) {
        refused.current = refused.current || Boolean(err.response);
        setFormError(message);
        setIsSaving(false);
        return;
      }
      onRefused(message, Boolean(err.response));
    }
  };

  return ReactDOM.createPortal(
    <div
      className="modal approvals-decide pay-decide ui-v2"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-decide-title"
    >
      <div className="modal-content">
        <h3 id="pay-decide-title">{lines.title}</h3>
        <div className="message">
          <p>{lines.question}</p>
          <div className="pay-decide-figures">
            {lines.lines.map((line) => (
              <p key={line} className="approvals-decide-what">
                {line}
              </p>
            ))}
          </div>
        </div>

        {(isReject || isReturn) && (
          <div className="form-container pay-decide-form">
            {isReturn && (
              <div className="input-row">
                <div className="input-container">
                  <div className="label-container">
                    <label htmlFor="pay-decide-amount">{PAY_TEXT.newPay}</label>
                  </div>
                  <div className="input-group-signup pay-decide-amount">
                    <span className="pay-decide-currency" aria-hidden="true">
                      ₱
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      id="pay-decide-amount"
                      value={form.amount}
                      onChange={setField("amount")}
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>
            )}

            {isReturn && (
              <div className="input-row">
                <div className="input-container">
                  <div className="label-container">
                    {lines.firstDate ? (
                      <span>{PAY_TEXT.effectiveFrom}</span>
                    ) : (
                      <label htmlFor="pay-decide-date">
                        {PAY_TEXT.effectiveFrom}
                      </label>
                    )}
                  </div>
                  {lines.firstDate ? (
                    <p className="pay-decide-fixed">{lines.firstDate}</p>
                  ) : (
                    <div className="input-group-signup">
                      <input
                        type="date"
                        id="pay-decide-date"
                        value={form.effectiveFrom}
                        onChange={setField("effectiveFrom")}
                        disabled={isSaving}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="input-row">
              <div className="input-container">
                <div className="label-container">
                  <label htmlFor="pay-decide-text">
                    {isReturn ? PAY_TEXT.note : PAY_TEXT.reason}{" "}
                  </label>
                  <span className="required">*</span>
                </div>
                <div className="input-group-signup">
                  <textarea
                    id="pay-decide-text"
                    rows={3}
                    maxLength={MAX_PAY_TEXT}
                    value={isReturn ? form.note : form.reason}
                    onChange={setField(isReturn ? "note" : "reason")}
                    disabled={isSaving}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {formError && <p className="feedback-message error">{formError}</p>}

        <div className="modal-buttons">
          <button
            type="button"
            onClick={() => onClose(refused.current)}
            className="btn modal-button approvals-cancel secondary"
            disabled={isSaving}
          >
            {lines.cancel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`btn modal-button${lines.danger ? " danger" : ""}`}
            disabled={!ready}
          >
            {lines.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

DecidePayChangeModal.propTypes = {
  action: PropTypes.oneOf(Object.values(PAY_ACTIONS)).isRequired,
  request: PropTypes.object.isRequired,
  onClose: PropTypes.func.isRequired,
  onDecided: PropTypes.func.isRequired,
  onRefused: PropTypes.func.isRequired,
};

export default DecidePayChangeModal;
