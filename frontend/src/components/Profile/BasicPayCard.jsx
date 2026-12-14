import PropTypes from "prop-types";
import StepTrail from "../Filing/StepTrail";
import { Field, SecretField } from "./ProfileView";
import { formatPeso } from "../../utils/money";
import { OWN_RECORD_NOTE } from "../../utils/pageAccess";
import {
  REQUEST_ACTIONS,
  REQUEST_TEXT,
  cardActions,
  earlierLine,
  earlierRequests,
  historyLines,
  openRequestLines,
  payTitle,
  payTrail,
  statusText,
  warningLines,
} from "../../utils/payChange";
import "./Profile.css";
import "./BasicPayCard.css";

const BUTTON_WORDS = {
  [REQUEST_ACTIONS.ACCEPT]: REQUEST_TEXT.acceptChanges,
  [REQUEST_ACTIONS.RESEND]: REQUEST_TEXT.editAndResend,
  [REQUEST_ACTIONS.DECLINE]: REQUEST_TEXT.decline,
  [REQUEST_ACTIONS.CANCEL]: REQUEST_TEXT.cancelRequest,
};

// The profile's Basic pay card (pay change approval, PR C5 choice f), for the main
// account and an Admin with the Pay Changes tick who sees the person's pay:
// - Current pay, masked with the eye button (a first basic salary: "Not set")
// - the open request: its lines (utils/payChange.js openRequestLines), the warnings, the
//   step trail, and its buttons: Cancel request while Pending; Accept changes, Edit and
//   resend and Decline while returned with changes
// - Pay history, oldest first; Earlier requests, newest first
// - "Change basic pay" / "Set basic pay" while nothing is open
// `canAct` is canChangePay: false on an Admin's own linked employee, where the card shows
// with the own-record note and no buttons. `onAction(action, request)` opens the window.
const BasicPayCard = ({ card, error, canAct, isOwnRecord, onAction }) => {
  const open = card?.open ?? null;
  const actions = cardActions(card, canAct);
  const canSend = actions.includes(REQUEST_ACTIONS.SEND);
  const answers = actions.filter((action) => action !== REQUEST_ACTIONS.SEND);
  const history = historyLines(card);
  const earlier = earlierRequests(card);
  const warnings = warningLines(open);

  return (
    <section className="profile-card basic-pay-card">
      <div className="profile-card-header">
        <h4 className="profile-card-title">{REQUEST_TEXT.cardTitle}</h4>
        {open && (
          <span className="basic-pay-status" data-status={open.status}>
            {statusText(open)}
          </span>
        )}
        {canSend && (
          <button
            type="button"
            className="btn"
            onClick={() => onAction(REQUEST_ACTIONS.SEND, null)}
          >
            {payTitle(card.kind)}
          </button>
        )}
      </div>

      {isOwnRecord && (
        <div className="profile-card-message">
          <p className="feedback-message">{OWN_RECORD_NOTE}</p>
        </div>
      )}

      {error && (
        <div className="profile-card-message">
          <p className="feedback-message error">{error}</p>
        </div>
      )}

      {!card && !error && (
        <div className="profile-card-message">{REQUEST_TEXT.loading}</div>
      )}

      {card && (
        <>
          <dl className="profile-fields basic-pay-fields">
            {card.kind === "First" || card.currentPay == null ? (
              <Field label={REQUEST_TEXT.currentPay} value={REQUEST_TEXT.notSet} />
            ) : (
              <SecretField
                label={REQUEST_TEXT.currentPay}
                value={formatPeso(card.currentPay)}
              />
            )}
          </dl>

          {open && (
            <div className="basic-pay-section basic-pay-open">
              <p className="basic-pay-heading">{REQUEST_TEXT.openRequest}</p>
              {openRequestLines(open).map((line) => (
                <p
                  key={line.key}
                  className={`basic-pay-line${
                    line.key === "amount" ? " basic-pay-what" : ""
                  }${line.key === "returned" ? " basic-pay-returned" : ""}`}
                >
                  {line.text}
                </p>
              ))}
              {warnings.length > 0 && (
                <div className="feedback-message warning basic-pay-warnings">
                  {warnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}
              <StepTrail steps={payTrail(open)} />
              {answers.length > 0 && (
                <div className="basic-pay-actions">
                  {answers.map((action) => (
                    <button
                      key={action}
                      type="button"
                      className={`btn basic-pay-button${
                        action === REQUEST_ACTIONS.RESEND ||
                        action === REQUEST_ACTIONS.ACCEPT
                          ? ""
                          : " basic-pay-outline"
                      }`}
                      onClick={() => onAction(action, open)}
                    >
                      {BUTTON_WORDS[action]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="basic-pay-section">
            <p className="basic-pay-heading">{REQUEST_TEXT.history}</p>
            {history.length === 0 ? (
              <p className="basic-pay-line basic-pay-empty">
                {REQUEST_TEXT.noHistory}
              </p>
            ) : (
              <ul className="basic-pay-list">
                {history.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="basic-pay-section">
            <p className="basic-pay-heading">{REQUEST_TEXT.earlier}</p>
            {earlier.length === 0 ? (
              <p className="basic-pay-line basic-pay-empty">
                {REQUEST_TEXT.noEarlier}
              </p>
            ) : (
              <ul className="basic-pay-list">
                {earlier.map((request) => (
                  <li key={request._id}>{earlierLine(request)}</li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
};

BasicPayCard.propTypes = {
  // GET /api/pay-changes/employee/:userId; null while loading or after a failed load
  card: PropTypes.object,
  error: PropTypes.string,
  canAct: PropTypes.bool,
  isOwnRecord: PropTypes.bool,
  onAction: PropTypes.func.isRequired,
};

export default BasicPayCard;
