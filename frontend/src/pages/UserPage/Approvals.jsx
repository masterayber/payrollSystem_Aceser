import { useCallback, useContext, useEffect, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import { Navigate, useLocation } from "react-router-dom";
import API from "../../api";
import { UserContext } from "../../context/UserContext";
import StepTrail from "../../components/Filing/StepTrail";
import ConfirmedMessageModal from "../../components/Modals/Confirmed/ConfirmedMessageModal";
import DecidePayChangeModal from "../../components/Modals/PayChange/DecidePayChangeModal";
import { formatDate } from "../../utils/dateFormatter";
import { refusalText } from "../../utils/feedback";
import { homePath } from "../../utils/roles";
import { approvalsTabFromAddress } from "../../utils/notifications";
import {
  APPROVALS_TEXT,
  APPROVAL_TABS,
  MAIN_ACCOUNT_TEXT,
  approvalsTrail,
  decideWindow,
  decidedMessage,
  filedBy,
  filingWhat,
  isMainAccountView,
  relieverLine,
  showsApprovals,
  splitApprovals,
} from "../../utils/filingApprovals";
import {
  PAY_ACTIONS,
  PAY_TAB,
  PAY_TEXT,
  employeeLine,
  jobLine,
  payApprovalsUrls,
  payCardActions,
  payCardLines,
  payLists,
  payTabCount,
  payTrail,
  payWaitsOnYou,
  showsPayTab,
  statusText,
  warningLines,
} from "../../utils/payChange";
import "../../components/Modals/Modal.css";
import "../../styles/UserCSS/Approvals.css";

// The window that asks before a decision is saved: who filed it, what it is, and "for
// Maricel Santos (on leave until Dec 9)" when the caller decides in a holder's place.
// Cancel is secondary (white), so it does not look like the solid confirm button. A
// Disapprove's confirm button is red (`danger`), an Approve's is navy.
const DecideWindow = ({ lines, danger, saving, onClose, onConfirm }) => {
  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  return ReactDOM.createPortal(
    <div
      className="modal approvals-decide ui-v2"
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
          {lines.endsChain && (
            <p className="approvals-ends-chain">{lines.endsChain}</p>
          )}
        </div>

        <div className="modal-buttons">
          <button
            type="button"
            onClick={onClose}
            className="btn modal-button approvals-cancel secondary"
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
    endsChain: PropTypes.string,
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
// never edit a filing. The main account's card (`mainAccount`) shows the Filing page's
// trail ("Waiting: Maricel Santos"), with the buttons on every Pending filing.
const FilingCard = ({ kind, filing, mainAccount, onDecide }) => {
  const canDecide = filing.canDecide === true;
  const details =
    kind === "overtime" ? filing.overtimeDetails : filing.leaveDetails;
  const reliever = relieverLine(filing);
  const name = filedBy(filing);

  return (
    <article className="approvals-card">
      <div className="approvals-card-head">
        <p className="approvals-card-name">{name}</p>
        <span className="approvals-status badge" data-status={filing.status}>
          {filing.status}
        </span>
      </div>
      <p className="approvals-card-what">{filingWhat(kind, filing)}</p>
      {details && <p className="approvals-card-line">{details}</p>}
      {reliever && <p className="approvals-card-line">{reliever}</p>}
      <p className="approvals-card-line">
        {`${APPROVALS_TEXT.filed} ${formatDate(filing.appliedAt)}`}
      </p>
      <StepTrail steps={approvalsTrail(filing, { mainAccount })} />

      {canDecide && (
        <div className="approvals-card-actions">
          <button
            type="button"
            className="btn approvals-button approvals-disapprove danger outline"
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
  mainAccount: PropTypes.bool,
  onDecide: PropTypes.func.isRequired,
};

// One pay change (PR C4): whose pay and their job, the old and new pay, from when, the
// reason, the 13th month effect, when it was sent (never by whom), any warning in the
// yellow box, the step trail, and Reject, Change and return and Approve while the caller
// decides it. A request waiting on the caller that they can't decide shows the server's
// reason where the buttons would be. On the main account's "To decide" (`mainAccount`),
// which lists every Pending request, a request waiting on someone else reads "Waiting on
// Maricel Santos" there instead.
const PayChangeCard = ({ request, waitsOnYou, mainAccount, onDecide }) => {
  const name = request.employee?.name || PAY_TEXT.unknownEmployee;
  const job = jobLine(request);
  const warnings = warningLines(request);
  const actions = payCardActions(request, { waitsOnYou, mainAccount });
  const you = payWaitsOnYou(request, { toDecide: waitsOnYou, mainAccount });

  return (
    <article className="approvals-card pay-card">
      <div className="approvals-card-head">
        <p className="approvals-card-name">{employeeLine(request)}</p>
        <span className="approvals-status badge" data-status={request.status}>
          {statusText(request)}
        </span>
      </div>
      {job && <p className="approvals-card-line">{job}</p>}
      {payCardLines(request).map((line) => (
        <p
          key={line.key}
          className={
            line.key === "amount" ? "approvals-card-what" : "approvals-card-line"
          }
        >
          {line.text}
        </p>
      ))}
      {warnings.length > 0 && (
        <div className="feedback-message warning pay-card-warnings">
          {warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </div>
      )}
      <StepTrail steps={payTrail(request, { you })} />

      {actions.buttons && (
        <div className="approvals-card-actions">
          <button
            type="button"
            className="btn approvals-button approvals-disapprove danger outline"
            aria-label={`${PAY_TEXT.reject} the pay change for ${name}`}
            onClick={() => onDecide(PAY_ACTIONS.REJECT, request)}
          >
            {PAY_TEXT.reject}
          </button>
          <button
            type="button"
            className="btn approvals-button approvals-outline secondary"
            aria-label={`${PAY_TEXT.changeAndReturn}: the pay change for ${name}`}
            onClick={() => onDecide(PAY_ACTIONS.RETURN, request)}
          >
            {PAY_TEXT.changeAndReturn}
          </button>
          <button
            type="button"
            className="btn approvals-button"
            aria-label={`${PAY_TEXT.approve} the pay change for ${name}`}
            onClick={() => onDecide(PAY_ACTIONS.APPROVE, request)}
          >
            {PAY_TEXT.approve}
          </button>
        </div>
      )}
      {actions.reason && (
        <p className="approvals-card-line pay-card-cannot">{actions.reason}</p>
      )}
    </article>
  );
};

PayChangeCard.propTypes = {
  request: PropTypes.object.isRequired,
  waitsOnYou: PropTypes.bool,
  mainAccount: PropTypes.bool,
  onDecide: PropTypes.func.isRequired,
};

// The employee Approvals page: the leave and overtime filings whose waiting step the
// caller decides (as its holder, or in the place of a holder on leave), and the ones
// they already decided. Shown to anyone who holds or may hold a step (`approves`).
// A third tab, Pay changes, shows only for whoever holds a pay step today (`decidesPay`,
// PR C4 decision 1(b)): the pay changes waiting on them, and the ones they decided this
// year.
// The main account (Super Admin brief, decision 1(b), PR SA2) has all three tabs, each
// "To decide" listing every request waiting in the company, with only the decisions it
// already has: Approve or Disapprove on any Pending filing (the Filing page's decision,
// which ends the chain), and the buttons on its own pay step only.
const Approvals = () => {
  const { userData } = useContext(UserContext);
  const approves = showsApprovals(userData);
  const mainAccount = isMainAccountView(userData);
  const decidesPay = showsPayTab(userData);

  const location = useLocation();

  const [lists, setLists] = useState({ leave: [], overtime: [] });
  const [selectedTab, setSelectedTab] = useState(APPROVAL_TABS[0].key);
  // Choice i (the bell's rows): the tab named in the address (`?tab=overtime`) when this
  // account has it; no tab, or one it lacks, keeps the tab showing (Leave on opening).
  // Read once per history entry (`location.key`), while rendering, so the page never
  // shows the wrong tab first; a bell row for another tab while the page is open is a
  // new entry, though the route doesn't open the page again.
  const [addressReadFor, setAddressReadFor] = useState(null);
  if (addressReadFor !== location.key) {
    setAddressReadFor(location.key);
    const addressTab = approvalsTabFromAddress(location.search, userData);
    if (addressTab) setSelectedTab(addressTab);
  }
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  // The decision being asked about: { kind, filing, decision }
  const [asking, setAsking] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");
  // The Pay changes tab: its two lists, and the decision being asked about
  // ({ action, request })
  const [payData, setPayData] = useState({ pending: [], decided: [] });
  const [payLoading, setPayLoading] = useState(true);
  const [payLoadError, setPayLoadError] = useState("");
  const [payAsking, setPayAsking] = useState(null);

  // Both pay lists at once. A failed reload keeps them as they were, under the red box.
  const payUrls = payApprovalsUrls(userData);
  const loadPayChanges = useCallback(async () => {
    try {
      const [pending, decided] = await Promise.all([
        API.get(payUrls.toDecide),
        API.get(payUrls.decided),
      ]);
      setPayData({
        pending: pending.data?.requests || [],
        decided: decided.data?.requests || [],
      });
      setPayLoadError("");
    } catch (err) {
      console.error("Failed to load the pay changes:", err);
      setPayLoadError(refusalText(err, PAY_TEXT.loadFailed));
    } finally {
      setPayLoading(false);
    }
  }, [payUrls.toDecide, payUrls.decided]);

  useEffect(() => {
    if (approves && decidesPay) loadPayChanges();
  }, [approves, decidesPay, loadPayChanges]);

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

  const handlePayDecide = (action, request) => {
    setActionError("");
    setPayAsking({ action, request });
  };

  // Saved: both pay lists reload, then the server's message shows (decided j)
  const handlePayDecided = async (message) => {
    setPayAsking(null);
    await loadPayChanges();
    setDoneMessage(message);
  };

  // Approve or Reject refused: the window closes, the refusal shows in the red box, and
  // the lists reload, since the request moved on (decided i)
  const handlePayRefused = (message, reachedServer) => {
    setPayAsking(null);
    setActionError(message);
    if (reachedServer) loadPayChanges();
  };

  // Change and return closed after a refusal inside the form: the lists reload
  const handlePayClose = (refused) => {
    setPayAsking(null);
    if (refused) loadPayChanges();
  };

  // Someone who holds no step (or an Admin account) and typed the address goes home, as
  // on a page they have no access to
  if (!approves) {
    return <Navigate to={homePath(userData?.role)} replace />;
  }

  // Leave, Overtime, and Pay changes for a pay step holder (decided a). The page opens
  // on Leave.
  const tabs = decidesPay ? [...APPROVAL_TABS, PAY_TAB] : APPROVAL_TABS;
  const tab = tabs.find((one) => one.key === selectedTab) ?? tabs[0];
  const onPayTab = tab.key === PAY_TAB.key;
  const { waiting, decided } = splitApprovals(lists[tab.key]);
  const pay = payLists(payData);

  const tabCount = (key) =>
    key === PAY_TAB.key
      ? payTabCount(payData.pending)
      : splitApprovals(lists[key]).waiting.length;

  const renderList = (filings, emptyText) =>
    filings.length === 0 ? (
      <p className="approvals-empty">{emptyText}</p>
    ) : (
      filings.map((filing) => (
        <FilingCard
          key={filing._id}
          kind={tab.key}
          filing={filing}
          mainAccount={mainAccount}
          onDecide={handleDecide}
        />
      ))
    );

  // `waitsOnYou`: the "To decide" list holds the requests waiting on the caller now, so
  // their trail reads "Waiting: you"
  const renderPayList = (requests, emptyText, waitsOnYou) =>
    requests.length === 0 ? (
      <p className="approvals-empty">{emptyText}</p>
    ) : (
      requests.map((request) => (
        <PayChangeCard
          key={request._id}
          request={request}
          waitsOnYou={waitsOnYou}
          mainAccount={mainAccount}
          onDecide={handlePayDecide}
        />
      ))
    );

  const shownLoadError = onPayTab ? payLoadError : loadError;
  const shownLoading = onPayTab ? payLoading : isLoading;

  return (
    <div className="main-content approvals-page ui-v2">
      <div className="data-card approvals-shell">
        <div
          className="approvals-tabs tabs"
          role="group"
          aria-label="Kinds of request"
        >
          {tabs.map((one) => {
            const count = tabCount(one.key);
            return (
              <button
                key={one.key}
                type="button"
                aria-pressed={one.key === tab.key}
                className={`approvals-tab tab ${
                  one.key === tab.key ? "active" : ""
                }`}
                onClick={() => setSelectedTab(one.key)}
              >
                <span>{one.label}</span>
                {count > 0 && (
                  <span
                    className="approvals-tab-count tab-count"
                    aria-label={`${count} to decide`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {shownLoadError && (
          <p className="feedback-message error">{shownLoadError}</p>
        )}
        {actionError && <p className="feedback-message error">{actionError}</p>}

        {shownLoading ? (
          <p className="approvals-empty">
            {onPayTab ? PAY_TEXT.loading : APPROVALS_TEXT.loading}
          </p>
        ) : (
          <>
            <section className="approvals-section">
              <h4 className="approvals-section-title">
                {APPROVALS_TEXT.waitingHeading}
              </h4>
              {onPayTab
                ? renderPayList(
                    pay.toDecide,
                    mainAccount ? PAY_TEXT.emptyAll : PAY_TEXT.emptyPending,
                    true,
                  )
                : renderList(
                    waiting,
                    mainAccount
                      ? MAIN_ACCOUNT_TEXT.emptyWaiting
                      : APPROVALS_TEXT.emptyWaiting,
                  )}
            </section>

            <section className="approvals-section">
              <h4 className="approvals-section-title">
                {APPROVALS_TEXT.decidedHeading}
              </h4>
              {onPayTab
                ? renderPayList(pay.decided, PAY_TEXT.emptyDecided, false)
                : renderList(decided, APPROVALS_TEXT.emptyDecided)}
            </section>
          </>
        )}
      </div>

      {payAsking && (
        <DecidePayChangeModal
          action={payAsking.action}
          request={payAsking.request}
          onClose={handlePayClose}
          onDecided={handlePayDecided}
          onRefused={handlePayRefused}
        />
      )}

      {asking && (
        <DecideWindow
          lines={decideWindow(
            asking.kind,
            asking.filing,
            asking.decision,
            undefined,
            { mainAccount },
          )}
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
