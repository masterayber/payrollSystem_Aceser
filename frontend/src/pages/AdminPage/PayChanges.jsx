import { useCallback, useContext, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Link, useLocation } from "react-router-dom";
import API from "../../api";
import { UserContext } from "../../context/UserContext";
import { EmployeeContext } from "../../context/EmployeeContext";
import StepTrail from "../../components/Filing/StepTrail";
import Dropdown from "../../components/Dropdown/Dropdown";
import ConfirmedMessageModal from "../../components/Modals/Confirmed/ConfirmedMessageModal";
import PayChangeModal from "../../components/Modals/PayChange/PayChangeModal";
import DecidePayChangeModal from "../../components/Modals/PayChange/DecidePayChangeModal";
import { manilaToday } from "../../utils/cutoff";
import { refusalText } from "../../utils/feedback";
import { payChangesTabFromAddress } from "../../utils/notifications";
import {
  PAY_ACTIONS,
  PAY_TEXT,
  REQUEST_ACTIONS,
  REQUEST_TEXT,
  employeeLine,
  jobLine,
  openRequestLines,
  payTrail,
  statusText,
  warningLines,
} from "../../utils/payChange";
import {
  ACTION_WORDS,
  PAGE_TABS,
  PAGE_TEXT,
  cardUrl,
  decidedYearOptions,
  defaultDecidedYear,
  emptyText,
  initialTabs,
  listUrl,
  openingTab,
  outcomeLine,
  pageTabs,
  profilePath,
  rowActions,
  rowCard,
  tabCount,
} from "../../utils/payChangesPage";
import "../../components/Modals/Modal.css";
import "../../styles/UserCSS/Approvals.css";
import "../../styles/AdminCSS/PayChanges.css";

const EMPTY_LISTS = { returned: [], open: [], decided: [], toApprove: [] };
const NO_TABS = { returned: false, open: false, decided: false, toApprove: false };

// The button's look: the main answer solid blue, Reject a red outline, the others a
// blue outline (as on the Approvals page and the Basic pay card)
const BUTTON_CLASS = {
  [REQUEST_ACTIONS.ACCEPT]: "",
  [REQUEST_ACTIONS.RESEND]: "",
  [REQUEST_ACTIONS.DECLINE]: " approvals-outline",
  [REQUEST_ACTIONS.CANCEL]: " approvals-outline",
  [PAY_ACTIONS.REJECT]: " approvals-disapprove",
  [PAY_ACTIONS.RETURN]: " approvals-outline",
  [PAY_ACTIONS.APPROVE]: "",
};

// One pay change: Name (ID) (a link to the profile with the Employees tick) and its
// status, "Department · Position", the request's lines (C5's openRequestLines: the
// amount, from when, the reason, the 13th month effect, who sent it and when, the round,
// the returned line), the warnings in the yellow box, a closed request's outcome line,
// the step trail, and the row's buttons (or why there are none).
const PayChangeRow = ({ request, tab, userData, today, busy, onAction }) => {
  const name = request.employee?.name || PAY_TEXT.unknownEmployee;
  const job = jobLine(request);
  const warnings = warningLines(request);
  const outcome = outcomeLine(request, today);
  const actions = rowActions(request, tab, userData);
  const link = profilePath(request, userData);

  return (
    <article className="approvals-card pay-card">
      <div className="approvals-card-head">
        <p className="approvals-card-name">
          {link ? (
            <Link to={link}>{employeeLine(request)}</Link>
          ) : (
            employeeLine(request)
          )}
        </p>
        <span className="approvals-status" data-status={request.status}>
          {statusText(request)}
        </span>
      </div>
      {job && <p className="approvals-card-line">{job}</p>}
      {openRequestLines(request, today).map((line) => (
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
      {outcome && (
        <p className="approvals-card-line pay-changes-outcome">{outcome}</p>
      )}
      <StepTrail
        steps={payTrail(request, {
          you: tab === PAGE_TABS.TO_APPROVE,
          today,
        })}
      />

      {actions.buttons.length > 0 && (
        <div className="approvals-card-actions">
          {actions.buttons.map((action) => (
            <button
              key={action}
              type="button"
              className={`btn approvals-button${BUTTON_CLASS[action] ?? ""}`}
              aria-label={`${ACTION_WORDS[action]}: the pay change for ${name}`}
              disabled={busy}
              onClick={() => onAction(action, request)}
            >
              {ACTION_WORDS[action]}
            </button>
          ))}
        </div>
      )}
      {actions.note && (
        <p className="approvals-card-line pay-card-cannot">{actions.note}</p>
      )}
    </article>
  );
};

PayChangeRow.propTypes = {
  request: PropTypes.object.isRequired,
  tab: PropTypes.string.isRequired,
  userData: PropTypes.object,
  today: PropTypes.string.isRequired,
  busy: PropTypes.bool,
  onAction: PropTypes.func.isRequired,
};

// The admin Pay Changes page (PR C6): every pay change request on the Admin's pay list
// (the main account: everyone's) in one place, under the tabs Returned to you, Open,
// Decided and, for the main account, To approve (the President's changes waiting on its
// step). Answers go through C5's windows (PayChangeModal), decisions through C4's
// (DecidePayChangeModal). Sending stays on the profile. The sidebar's count follows
// through refreshDataSection when the page opens and after each action.
const PayChanges = () => {
  const { userData, refreshDataSection } = useContext(UserContext);
  const { reloadEmployees } = useContext(EmployeeContext);
  const role = userData?.role;
  const today = manilaToday();
  const location = useLocation();

  const [lists, setLists] = useState(EMPTY_LISTS);
  // Which lists were asked for at least once (after an action every one reloads), which
  // are loading, and each one's failed-load text
  const [loaded, setLoaded] = useState(NO_TABS);
  const [loading, setLoading] = useState(NO_TABS);
  const [loadErrors, setLoadErrors] = useState({});
  // null until the first lists are in, then the opening tab (P3)
  const [selectedTab, setSelectedTab] = useState(null);
  const yearOptions = decidedYearOptions();
  const [year, setYear] = useState(defaultDecidedYear);
  // The year of the Decided rows on screen ("" while none), the year picked last (a
  // reply for another year is dropped), and the year Decided was last asked for
  const [decidedFor, setDecidedFor] = useState("");
  const latestYear = useRef(year);
  const decidedAsked = useRef("");
  const [actionError, setActionError] = useState("");
  // The window open now: { window: "request" | "decide", action, request, card? }
  const [asking, setAsking] = useState(null);
  // Edit and resend is loading the person's card
  const [isOpening, setIsOpening] = useState(false);
  const [doneMessage, setDoneMessage] = useState("");
  // Choice i (the bell's rows): the tab named in the address (`?tab=returned`) when this
  // account has it, picked as a tab click does; the opening tab (P3) then keeps it. No
  // tab, or one it lacks, keeps the tab showing (on opening: P3 as before). Read once
  // per history entry (`location.key`), while rendering, so the page never shows the
  // wrong tab first; a bell row for another tab while the page is open is a new entry,
  // though the route doesn't open the page again.
  const [addressReadFor, setAddressReadFor] = useState(null);
  if (addressReadFor !== location.key) {
    setAddressReadFor(location.key);
    const addressTab = payChangesTabFromAddress(location.search, { role });
    if (addressTab) {
      setActionError("");
      setSelectedTab(addressTab);
    }
  }

  // The sidebar's count (decision 1(a)): the numbers of the sign-in and /me replies
  const refreshCounts = useCallback(
    () => refreshDataSection(["returnedPayChanges", "pendingPayApprovals"]),
    [refreshDataSection],
  );

  // One list. A failed reload keeps the rows as they were, under the red box. A Decided
  // reply for a year no longer picked is dropped. Returns the rows, or null.
  const loadList = useCallback(async (tab, forYear) => {
    const isDecided = tab === PAGE_TABS.DECIDED;
    const stale = () => isDecided && forYear !== latestYear.current;
    const finish = () => {
      setLoading((prev) => ({ ...prev, [tab]: false }));
      setLoaded((prev) => ({ ...prev, [tab]: true }));
    };
    setLoading((prev) => ({ ...prev, [tab]: true }));
    try {
      const { data } = await API.get(listUrl(tab, forYear));
      if (stale()) return null;
      const requests = Array.isArray(data?.requests) ? data.requests : [];
      setLists((prev) => ({ ...prev, [tab]: requests }));
      if (isDecided) setDecidedFor(forYear);
      setLoadErrors((prev) => ({ ...prev, [tab]: "" }));
      finish();
      return requests;
    } catch (err) {
      console.error("Failed to load the pay changes:", err);
      if (stale()) return null;
      if (isDecided) decidedAsked.current = "";
      setLoadErrors((prev) => ({
        ...prev,
        [tab]: refusalText(err, PAGE_TEXT.loadFailed),
      }));
      finish();
      return null;
    }
  }, []);

  // On open: Returned to you, Open and (main account) To approve, then the opening tab;
  // and the sidebar's count
  useEffect(() => {
    let ignore = false;
    const tabs = initialTabs({ role });
    const start = async () => {
      const results = await Promise.all(tabs.map((tab) => loadList(tab)));
      if (ignore) return;
      const got = Object.fromEntries(
        tabs.map((tab, index) => [tab, results[index] || []]),
      );
      setSelectedTab((prev) => prev ?? openingTab({ role }, got));
    };
    start();
    refreshCounts();
    return () => {
      ignore = true;
    };
  }, [role, loadList, refreshCounts]);

  // Decided loads when its tab is first opened, and when the year changes (and again on
  // opening the tab after a failed load: loadList forgets the year it failed for)
  useEffect(() => {
    if (selectedTab !== PAGE_TABS.DECIDED || decidedAsked.current === year) return;
    decidedAsked.current = year;
    latestYear.current = year;
    loadList(PAGE_TABS.DECIDED, year);
  }, [selectedTab, year, loadList]);

  // After an action: every list loaded so far, the sidebar's count, and the shared
  // Employees list (the "Pay awaiting approval" badge and the Dashboard's count)
  const reloadAll = useCallback(async () => {
    const tabs = Object.keys(loaded).filter((tab) => loaded[tab]);
    await Promise.all(
      tabs.map((tab) =>
        loadList(tab, tab === PAGE_TABS.DECIDED ? latestYear.current : undefined),
      ),
    );
    refreshCounts();
    reloadEmployees?.();
  }, [loaded, loadList, refreshCounts, reloadEmployees]);

  const openRequestWindow = async (action, request) => {
    if (action !== REQUEST_ACTIONS.RESEND) {
      setAsking({ window: "request", action, request, card: rowCard(request) });
      return;
    }
    // Edit and resend works against the pay history, as on the profile: the card first
    setIsOpening(true);
    try {
      const { data } = await API.get(cardUrl(request));
      setAsking({ window: "request", action, request, card: data });
    } catch (err) {
      console.error("Failed to load the basic pay card:", err);
      setActionError(refusalText(err, REQUEST_TEXT.loadFailed));
    } finally {
      setIsOpening(false);
    }
  };

  const handleAction = (action, request) => {
    setActionError("");
    if (Object.values(PAY_ACTIONS).includes(action)) {
      setAsking({ window: "decide", action, request });
      return;
    }
    openRequestWindow(action, request);
  };

  // Saved: the lists reload, then the server's message shows
  const handleDone = async (message) => {
    setAsking(null);
    await reloadAll();
    setDoneMessage(message);
  };

  // Closed; after a refusal inside the window the request may have moved on, so reload
  const handleClose = (refused) => {
    setAsking(null);
    if (refused) reloadAll();
  };

  // Approve or Reject refused (C4 decided i): the window closes, the refusal shows in
  // the page's red box, and the lists reload
  const handleRefused = (message, reachedServer) => {
    setAsking(null);
    setActionError(message);
    if (reachedServer) reloadAll();
  };

  const selectTab = (key) => {
    setActionError("");
    setSelectedTab(key);
  };

  // Another year: the rows of the year before go while the new year loads
  const selectYear = (value) => {
    if (value === year) return;
    setActionError("");
    latestYear.current = value;
    setLists((prev) => ({ ...prev, decided: [] }));
    setDecidedFor("");
    setLoadErrors((prev) => ({ ...prev, [PAGE_TABS.DECIDED]: "" }));
    setYear(value);
  };

  const tabs = pageTabs({ role });
  const tab = tabs.find((one) => one.key === selectedTab)?.key ?? null;
  const rows = tab ? lists[tab] : [];
  const isDecided = tab === PAGE_TABS.DECIDED;
  const shownError = tab ? loadErrors[tab] : "";
  // "Loading pay changes..." until the opening tab is known, and while a list loads for
  // the first time (Decided: for the year picked); a reload keeps the rows on screen
  const showLoading =
    !tab ||
    !loaded[tab] ||
    (loading[tab] && isDecided && decidedFor !== year);

  return (
    <div className="main-content approvals-page pay-changes-page">
      <div className="data-card approvals-shell">
        <div className="approvals-tabs" role="group" aria-label="Pay changes">
          {tabs.map((one) => {
            const count = tabCount(one.key, lists);
            return (
              <button
                key={one.key}
                type="button"
                aria-pressed={one.key === tab}
                className={`approvals-tab ${one.key === tab ? "active" : ""}`}
                onClick={() => selectTab(one.key)}
              >
                <span>{one.label}</span>
                {count > 0 && (
                  <span
                    className="approvals-tab-count"
                    aria-label={`${count} waiting`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {isDecided && (
          <div className="pay-changes-year">
            <span className="pay-changes-year-label">{PAGE_TEXT.year}</span>
            <Dropdown
              options={yearOptions}
              placeholder={PAGE_TEXT.year}
              value={year}
              onSelect={selectYear}
            />
          </div>
        )}

        {shownError && <p className="feedback-message error">{shownError}</p>}
        {actionError && <p className="feedback-message error">{actionError}</p>}

        {showLoading ? (
          <p className="approvals-empty">{PAGE_TEXT.loading}</p>
        ) : (
          <section className="approvals-section">
            {rows.length === 0
              ? !shownError && (
                  <p className="approvals-empty">
                    {emptyText(tab, year)}
                  </p>
                )
              : rows.map((request) => (
                  <PayChangeRow
                    key={request._id}
                    request={request}
                    tab={tab}
                    userData={userData}
                    today={today}
                    busy={isOpening}
                    onAction={handleAction}
                  />
                ))}
          </section>
        )}
      </div>

      {asking?.window === "request" && (
        <PayChangeModal
          action={asking.action}
          card={asking.card}
          request={asking.request}
          job={asking.card?.employee}
          onClose={handleClose}
          onDone={handleDone}
        />
      )}

      {asking?.window === "decide" && (
        <DecidePayChangeModal
          action={asking.action}
          request={asking.request}
          onClose={handleClose}
          onDecided={handleDone}
          onRefused={handleRefused}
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

export default PayChanges;
