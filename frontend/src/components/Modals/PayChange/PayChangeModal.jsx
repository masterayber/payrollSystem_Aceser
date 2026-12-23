import { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import API from "../../../api";
import { manilaToday } from "../../../utils/cutoff";
import { refusalText } from "../../../utils/feedback";
import {
  MAX_PAY_TEXT,
  REQUEST_ACTIONS,
  REQUEST_TEXT,
  answerBody,
  answerWindow,
  canSendPay,
  payDateRange,
  payFormLines,
  payFormStart,
  requestDoneMessage,
  requestUrl,
  resendBody,
  sendBody,
} from "../../../utils/payChange";
import "../Modal.css";
import "../../../styles/UserCSS/Approvals.css";
import "../../Profile/BasicPayCard.css";

// The sender's pay change windows (PR C5), opened from the profile's Basic pay card or
// from Edit Employee's "Change basic pay" button. Windows inside the page, never a
// browser pop-up.
// - SEND: "Change basic pay" (or "Set basic pay" for a first basic salary): New basic
//   pay, Effectivity date (none for a first pay: it takes effect on the start date) and
//   Reason. As they are typed: the tag (Backdated, From today, Future), the change
//   against the pay in force on that day, the server's warnings in the yellow box, and
//   the approvals line from the card's `sendCheck`. With the server's refusal in red,
//   Send stays greyed.
// - RESEND: "Edit and resend", the same form filled with the returned figures and the
//   reason as sent
// - ACCEPT, DECLINE, CANCEL: a question; Decline takes an optional note and Cancel an
//   optional reason
// A refusal shows in red inside the window and the typed figures stay; it clears as soon
// as a field is changed. After a save, `onDone(message)` gets the server's message and
// any warnings. `onClose(refused)` says whether the server refused something meanwhile,
// so the page can reload the card.
const PayChangeModal = ({ action, card, request, job, onClose, onDone }) => {
  const isForm =
    action === REQUEST_ACTIONS.SEND || action === REQUEST_ACTIONS.RESEND;
  const today = manilaToday();
  const startKey = job?.startDate;

  const [form, setForm] = useState(() => payFormStart(action, request));
  const [typed, setTyped] = useState("");
  const [formError, setFormError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const refused = useRef(false);

  useEffect(() => {
    // Edit Employee may be open underneath: put back what it set, not ""
    const before = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = before;
    };
  }, []);

  const setField = (field) => (event) => {
    setFormError("");
    setForm((prev) => ({ ...prev, [field]: event.target.value }));
  };

  const setTypedText = (event) => {
    setFormError("");
    setTyped(event.target.value);
  };

  const lines = isForm
    ? payFormLines(action, card, form, { startKey, today })
    : null;
  const words = isForm ? null : answerWindow(action, request);
  const range = payDateRange(job, card?.employee?.status, today);
  const isFirst = card?.kind === "First";

  const ready = !isSaving && (!isForm || canSendPay(action, card, form));

  const bodyFor = () => {
    if (action === REQUEST_ACTIONS.SEND) return sendBody(card, form);
    if (action === REQUEST_ACTIONS.RESEND) return resendBody(request, form);
    return answerBody(action, request, typed);
  };

  const handleConfirm = async () => {
    if (!ready) return;
    setIsSaving(true);
    setFormError("");
    try {
      const { data } = await API.post(requestUrl(action, request), bodyFor());
      onDone(requestDoneMessage(data));
    } catch (err) {
      console.error("Failed to save the pay change:", err);
      refused.current = refused.current || Boolean(err.response);
      setFormError(
        refusalText(
          err,
          isForm ? REQUEST_TEXT.sendFailed : REQUEST_TEXT.answerFailed,
        ),
      );
      setIsSaving(false);
    }
  };

  const title = isForm ? lines.title : words.title;

  return ReactDOM.createPortal(
    <div
      className="modal approvals-decide pay-decide pay-request ui-v2"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-request-title"
    >
      <div className="modal-content">
        <h3 id="pay-request-title">{title}</h3>

        {!isForm && (
          <>
            <div className="message">
              <p>{words.question}</p>
            </div>
            {words.field && (
              <div className="form-container pay-decide-form">
                <div className="input-row">
                  <div className="input-container">
                    <div className="label-container">
                      <label htmlFor="pay-request-text">
                        {words.field} {REQUEST_TEXT.optional}
                      </label>
                    </div>
                    <div className="input-group-signup">
                      <textarea
                        id="pay-request-text"
                        rows={3}
                        maxLength={MAX_PAY_TEXT}
                        value={typed}
                        onChange={setTypedText}
                        disabled={isSaving}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {isForm && (
          <>
            {lines.currentPay && (
              <div className="message">
                <p>{lines.currentPay}</p>
              </div>
            )}

            <div className="form-container pay-decide-form">
              <div className="input-row">
                <div className="input-container">
                  <div className="label-container">
                    <label htmlFor="pay-request-amount">
                      {REQUEST_TEXT.newPay}
                    </label>{" "}
                    <span className="required">*</span>
                  </div>
                  <div className="input-group-signup pay-decide-amount">
                    <span className="pay-decide-currency" aria-hidden="true">
                      ₱
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      id="pay-request-amount"
                      placeholder="0.00"
                      value={form.amount}
                      onChange={setField("amount")}
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>

              <div className="input-row">
                <div className="input-container">
                  <div className="label-container">
                    {isFirst ? (
                      <span>{REQUEST_TEXT.effectiveFrom}</span>
                    ) : (
                      <>
                        <label htmlFor="pay-request-date">
                          {REQUEST_TEXT.effectiveFrom}
                        </label>{" "}
                        <span className="required">*</span>
                      </>
                    )}
                    {lines.tag && (
                      <span className="pay-request-tag">{lines.tag}</span>
                    )}
                  </div>
                  {isFirst ? (
                    <>
                      <p className="pay-decide-fixed">{lines.firstDate}</p>
                      <p className="pay-field-note">
                        {REQUEST_TEXT.firstDateHint}
                      </p>
                    </>
                  ) : (
                    <div className="input-group-signup">
                      <input
                        type="date"
                        id="pay-request-date"
                        min={range.min || undefined}
                        max={range.max || undefined}
                        value={form.effectiveFrom}
                        onChange={setField("effectiveFrom")}
                        disabled={isSaving}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="input-row">
                <div className="input-container">
                  <div className="label-container">
                    <label htmlFor="pay-request-reason">
                      {REQUEST_TEXT.reason}
                    </label>{" "}
                    <span className="required">*</span>
                  </div>
                  <div className="input-group-signup">
                    <textarea
                      id="pay-request-reason"
                      rows={3}
                      maxLength={MAX_PAY_TEXT}
                      value={form.reason}
                      onChange={setField("reason")}
                      disabled={isSaving}
                    />
                  </div>
                </div>
              </div>
            </div>

            {(lines.change || lines.approvals) && (
              <div className="message pay-request-lines">
                {lines.change && (
                  <p className="approvals-decide-what">{lines.change}</p>
                )}
                {lines.approvals && <p>{lines.approvals}</p>}
              </div>
            )}

            {lines.warnings.length > 0 && (
              <div className="feedback-message warning pay-request-warnings">
                {lines.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            )}

            {lines.refusal && (
              <p className="feedback-message error">{lines.refusal}</p>
            )}
          </>
        )}

        {formError && <p className="feedback-message error">{formError}</p>}

        <div className="modal-buttons">
          <button
            type="button"
            onClick={() => onClose(refused.current)}
            className="btn modal-button approvals-cancel secondary"
            disabled={isSaving}
          >
            {isForm ? REQUEST_TEXT.cancel : words.cancel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`btn modal-button${words?.danger ? " danger" : ""}`}
            disabled={!ready}
          >
            {isForm ? REQUEST_TEXT.send : words.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

PayChangeModal.propTypes = {
  action: PropTypes.oneOf(Object.values(REQUEST_ACTIONS)).isRequired,
  // The card's reply (GET /api/pay-changes/employee/:userId)
  card: PropTypes.object.isRequired,
  // The open request, for every action but SEND
  request: PropTypes.object,
  // The profile's job description: the start date and the last working day
  job: PropTypes.object,
  onClose: PropTypes.func.isRequired,
  onDone: PropTypes.func.isRequired,
};

export default PayChangeModal;
