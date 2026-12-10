import { useCallback, useContext, useEffect, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import { Navigate } from "react-router-dom";
import API from "../../api";
import { UserContext } from "../../context/UserContext";
import StepTrail from "../../components/Filing/StepTrail";
import ConfirmedMessageModal from "../../components/Modals/Confirmed/ConfirmedMessageModal";
import { formatDate } from "../../utils/dateFormatter";
import { refusalText } from "../../utils/feedback";
import { homePath } from "../../utils/roles";
import {
  APPROVALS_TEXT,
  APPROVAL_TABS,
  decideWindow,
  decidedMessage,
  filedBy,
  filingWhat,
  relieverLine,
  splitApprovals,
  trailSteps,
} from "../../utils/filingApprovals";
import "../../components/Modals/Modal.css";
import "../../styles/UserCSS/Approvals.css";

// The window that asks before a decision is saved: who filed it, what it is, and "for
// Maricel Santos (on leave until Dec 9)" when the caller decides in a holder's place.
// Cancel is outlined, so it does not look like the solid confirm button. A Disapprove's
// confirm button is red (`danger`, Modal.css), an Approve's stays blue.
const DecideWindow = ({ lines, danger, saving, onClose, onConfirm }) => {
  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  return ReactDOM.createPortal(
    <div
      className="modal approvals-decide"
      role="dialog"
      aria-modal="true"
      aria-labelledby="approvals-decide-title"
    >
      <div className="modal-content">
        <h3 id="approvals-decide-title">{lines.title}</h3>
        <div className="message">
          <p>{lines.question}</p>
          <p className="approvals-decide-what">{lines.what}</p>
          {lines.actingFor && (
            <p className="approvals-acting-for">{lines.actingFor}</p>
          )}
        </div>

        <div className="modal-buttons">
          <button
            type="button"
            onClick={onClose}
            className="btn modal-button approvals-cancel"
            disabled={saving}
          >
            {lines.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`btn modal-button${danger ? " danger" : ""}`}
            disabled={saving}
          >
            {lines.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

DecideWindow.propTypes = {
  lines: PropTypes.shape({
    title: PropTypes.string.isRequired,
    question: PropTypes.string.isRequired,
    what: PropTypes.string.isRequired,
    actingFor: PropTypes.string,
    confirm: PropTypes.string.isRequired,
    cancel: PropTypes.string.isRequired,
  }).isRequired,
  danger: PropTypes.bool,
  saving: PropTypes.bool,
  onClose: PropTypes.func.isRequired,
  onConfirm: PropTypes.func.isRequired,
};

// One filing: who filed it and what, its reliever (a leave that has one), its step trail
// ("Waiting: you (for Maricel Santos)" says whose place the caller decides in), and
// Approve and Disapprove while the caller decides its waiting step. No Edit: approvers
// never edit a filing.
const FilingCard = ({ kind, filing, onDecide }) => {
  const canDecide = filing.canDecide === true;
  const details =
    kind === "overtime" ? filing.overtimeDetails : filing.leaveDetails;
  const reliever = relieverLine(filing);
  const name = filedBy(filing);

  return (
    <article className="approvals-card">
      <div className="approvals-card-head">
        <p className="approvals-card-name">{name}</p>
        <span className="approvals-status" data-status={filing.status}>
          {filing.status}
        </span>
      </div>
      <p className="approvals-card-what">{filingWhat(kind, filing)}</p>
      {details && <p className="approvals-card-line">{details}</p>}
      {reliever && <p className="approvals-card-line">{reliever}</p>}
      <p className="approvals-card-line">
        {`${APPROVALS_TEXT.filed} ${formatDate(filing.appliedAt)}`}
      </p>
      <StepTrail steps={trailSteps(filing, { you: canDecide })} />

      {canDecide && (
        <div className="approvals-card-actions">
          <button
            type="button"
            className="btn approvals-button approvals-disapprove"
            aria-label={`${APPROVALS_TEXT.disapprove} the request of ${name}`}
            onClick={() => onDecide(kind, filing, "Disapproved")}
          >
            {APPROVALS_TEXT.disapprove}
          </button>
          <button
            type="button"
            className="btn approvals-button"
            aria-label={`${APPROVALS_TEXT.approve} the request of ${name}`}
            onClick={() => onDecide(kind, filing, "Approved")}
          >
            {APPROVALS_TEXT.approve}
          </button>
        </div>
      )}
    </article>
  );
};

FilingCard.propTypes = {
  kind: PropTypes.string.isRequired,
  filing: PropTypes.object.isRequired,
  onDecide: PropTypes.func.isRequired,
};

// The employee Approvals page: the leave and overtime filings whose waiting step the
// caller decides (as its holder, or in the place of a holder on leave), and the ones
// they already decided. Shown to anyone who holds or may hold a step (`approves`).
const Approvals = () => {
  const { userData } = useContext(UserContext);
  const approves = userData?.approves === true;

  const [lists, setLists] = useState({ leave: [], overtime: [] });
  const [selectedTab, setSelectedTab] = useState(APPROVAL_TABS[0].key);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  // The decision being asked about: { kind, filing, decision }
  const [asking, setAsking] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");

  // A failed reload keeps the lists as they were, under the red box
  const loadApprovals = useCallback(async () => {
    try {
      const { data } = await API.get("/api/filing/approvals");
      setLists({ leave: data?.leave || [], overtime: data?.overtime || [] });
      setLoadError("");
    } catch (err) {
      console.error("Failed to load the approvals:", err);
      setLoadError(refusalText(err, APPROVALS_TEXT.loadFailed));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (approves) loadApprovals();
  }, [approves, loadApprovals]);

  const handleDecide = (kind, filing, decision) => {
    setActionError("");
    setAsking({ kind, filing, decision });
  };

  const handleConfirm = async () => {
    if (!asking || isSaving) return;
    const { kind, filing, decision } = asking;

    try {
      setIsSaving(true);
      const { data } = await API.patch(
        `/api/filing/${kind}/${filing._id}/status`,
        { status: decision },
      );
      setAsking(null);
      await loadApprovals();
      setDoneMessage(decidedMessage(decision, data));
    } catch (err) {
      console.error("Failed to save the decision:", err);
      setAsking(null);
      setActionError(refusalText(err, APPROVALS_TEXT.decideFailed));
      // A refusal means the filing moved on (decided by someone else, or it waits for
      // another person now): show it as it is
      if (err.response) loadApprovals();
    } finally {
      setIsSaving(false);
    }
  };

  // Someone who holds no step and typed the address goes home, as on a page they have
  // no access to
  if (!approves) {
    return <Navigate to={homePath(userData?.role)} replace />;
  }

  const tab =
    APPROVAL_TABS.find((one) => one.key === selectedTab) ?? APPROVAL_TABS[0];
  const { waiting, decided } = splitApprovals(lists[tab.key]);

  const renderList = (filings, emptyText) =>
    filings.length === 0 ? (
      <p className="approvals-empty">{emptyText}</p>
    ) : (
      filings.map((filing) => (
        <FilingCard
          key={filing._id}
          kind={tab.key}
          filing={filing}
          onDecide={handleDecide}
        />
      ))
    );

  return (
    <div className="main-content approvals-page">
      <div className="data-card approvals-shell">
        <div className="approvals-header">
          <h2 className="approvals-title">{APPROVALS_TEXT.title}</h2>
        </div>

        <div
          className="approvals-tabs"
          role="group"
          aria-label="Kinds of request"
        >
          {APPROVAL_TABS.map((one) => {
            const count = splitApprovals(lists[one.key]).waiting.length;
            return (
              <button
                key={one.key}
                type="button"
                aria-pressed={one.key === tab.key}
                className={`approvals-tab ${
                  one.key === tab.key ? "active" : ""
                }`}
                onClick={() => setSelectedTab(one.key)}
              >
                <span>{one.label}</span>
                {count > 0 && (
                  <span
                    className="approvals-tab-count"
                    aria-label={`${count} to decide`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {loadError && <p className="feedback-message error">{loadError}</p>}
        {actionError && <p className="feedback-message error">{actionError}</p>}

        {isLoading ? (
          <p className="approvals-empty">{APPROVALS_TEXT.loading}</p>
        ) : (
          <>
            <section className="approvals-section">
              <h4 className="approvals-section-title">
                {APPROVALS_TEXT.waitingHeading}
              </h4>
              {renderList(waiting, APPROVALS_TEXT.emptyWaiting)}
            </section>

            <section className="approvals-section">
              <h4 className="approvals-section-title">
                {APPROVALS_TEXT.decidedHeading}
              </h4>
              {renderList(decided, APPROVALS_TEXT.emptyDecided)}
            </section>
          </>
        )}
      </div>

      {asking && (
        <DecideWindow
          lines={decideWindow(asking.kind, asking.filing, asking.decision)}
          danger={asking.decision === "Disapproved"}
          saving={isSaving}
          onClose={() => setAsking(null)}
          onConfirm={handleConfirm}
        />
      )}

      {doneMessage && (
        <ConfirmedMessageModal
          message={doneMessage}
          onClose={() => setDoneMessage("")}
        />
      )}
    </div>
  );
};

export default Approvals;
