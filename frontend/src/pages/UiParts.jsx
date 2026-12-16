import { useCallback, useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import {
  IconDotsVertical,
  IconPlus,
  IconProgressCheck,
  IconSearch,
} from "@tabler/icons-react";
import Pagination from "../components/Pagination/Pagination";
import Dropdown from "../components/Dropdown/Dropdown";
import StepTrail from "../components/Filing/StepTrail";
import { PASSWORD_HINT } from "../utils/password";

// The design system's preview page, /ui-parts (UI remodel plan, U0, decided 12): every
// shared part of styles/ui/ in every state, inside the ui-v2 switch. Development only:
// main.jsx adds the route under `npm run dev` and a production build leaves this page
// out. Needs no sign-in and calls no server. Sample names are the seed accounts'.

// The preview's own layout (sections, rows, the sample table's columns). Kept in this
// file so it is dropped from the build with the page; the parts' look is all in
// styles/ui/.
const PREVIEW_CSS = `
body:has(.ui-parts-page) {
  background: var(--ui-page);
}

.ui-parts-page {
  align-self: stretch;
  width: 100%;
  min-height: 100vh;
  padding: var(--ui-space-6);
  background: var(--ui-page);
}

.ui-parts-page .ui-parts-inner {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-4);
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
}

.ui-parts-page .ui-parts-section {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-4);
  overflow: visible;
}

.ui-parts-page .ui-parts-lead {
  margin: var(--ui-space-2) 0 0;
  color: var(--ui-text-muted);
  font-size: var(--ui-text-md);
}

.ui-parts-page .ui-parts-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ui-space-2) var(--ui-space-4);
  font-size: var(--ui-text-md);
}

.ui-parts-page .ui-parts-caption {
  margin: 0;
  color: var(--ui-text-subtle);
  font-size: var(--ui-text-xs);
}

.ui-parts-page .ui-parts-group {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-2);
}

.ui-parts-page .ui-parts-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ui-space-3);
}

.ui-parts-page .ui-parts-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  align-items: start;
  gap: var(--ui-space-4);
}

.ui-parts-page .ui-parts-text {
  margin: 0;
  font-size: var(--ui-text-md);
}

.ui-parts-page .search-container {
  margin-top: 0;
}

.ui-parts-page .ui-parts-filing-table .table-header,
.ui-parts-page .ui-parts-filing-table .table-content {
  display: grid;
  grid-template-columns:
    minmax(140px, 1.2fr)
    minmax(130px, 0.9fr)
    minmax(140px, 1fr)
    minmax(70px, 0.5fr)
    minmax(120px, 0.8fr);
  min-width: 720px;
}

.ui-parts-page .ui-parts-empty-table .table-header {
  display: grid;
  grid-template-columns: repeat(3, minmax(140px, 1fr));
  min-width: 480px;
}

.ui-parts-page .ui-parts-form {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-4);
  margin-top: var(--ui-space-4);
}
`;

const FILINGS = [
  {
    id: "f1",
    name: "Carlo Mercado",
    type: "Vacation Leave",
    dates: "Dec 21 to Dec 23",
    days: "3",
    status: "Pending",
  },
  {
    id: "f2",
    name: "Maricel Santos",
    type: "Special Leave Benefits for Women",
    dates: "Jan 4 to Mar 1",
    days: "40",
    status: "Approved",
  },
  {
    id: "f3",
    name: "Jerome Bautista",
    type: "Sick Leave",
    dates: "Dec 9",
    days: "1",
    status: "Disapproved",
  },
  {
    id: "f4",
    name: "Ramon Domingo",
    type: "Vacation Leave",
    dates: "Dec 28 to Dec 29",
    days: "2",
    status: "Cancelled",
  },
];

const THIRTEENTH = [
  { id: "t1", name: "Carlo Mercado", months: "12", total: "₱300,000.00", pay: "₱25,000.00" },
  { id: "t2", name: "Jerome Bautista", months: "7", total: "₱154,000.00", pay: "₱12,833.33" },
  { id: "t3", name: "Celia Navarro", months: "12", total: "₱420,000.00", pay: "₱35,000.00" },
];

const STATUS_TONES = [
  {
    tone: "Green",
    statuses: ["Approved", "Active", "Regular", "On-Time", "Delivered", "Paid"],
  },
  {
    tone: "Yellow",
    statuses: [
      "Pending",
      "Due for regularization",
      "Pay needs an update",
      "Late",
      "Returned",
    ],
  },
  {
    tone: "Red",
    statuses: ["Disapproved", "Resigned", "Absent", "No Time Out", "Rejected"],
  },
  {
    tone: "Grey",
    statuses: ["Cancelled", "Draft", "Rest Day", "Weekend", "Not hired yet"],
  },
  { tone: "Navy", statuses: ["Probationary", "On-Leave", "Open"] },
];

const TONES = ["success", "warning", "danger", "neutral", "info"];

const LEAVE_TYPES = [
  "--Select Leave Type--",
  "Vacation Leave",
  "Sick Leave",
  "Special Leave Benefits for Women",
];

const TABS = [
  { key: "leave", label: "Leave", count: 2 },
  { key: "overtime", label: "Overtime", count: 1 },
  { key: "pay", label: "Pay changes", count: 0 },
];

const TRAIL_WAITING = [
  { place: 1, state: "approved", text: "✓ Ramon Domingo", title: "Approved Dec 3" },
  { place: 2, state: "yours", text: "Waiting: you" },
  { place: 3, state: "later", text: "Vice President" },
];

const TRAIL_ENDED = [
  { place: 1, state: "approved", text: "✓ Ramon Domingo", title: "Approved Dec 3" },
  { place: 2, state: "disapproved", text: "✗ Maricel Santos", title: "Disapproved Dec 4" },
  { place: 3, state: "returned", text: "↩ Celia Navarro" },
  { place: 4, state: "waiting", text: "Waiting: President" },
  { place: 5, state: "stuck", text: "HR Head can't act now: decide here" },
];

// A window as a group PR draws it: outside the page (a portal), with ui-v2 on its own
// outer .modal. Escape or either button closes it. Opening it moves the focus to its
// first field or button (the form's Email, the decide window's Cancel); closing it
// gives the focus back to the button that opened it. (The portal's shared windows don't
// move the focus yet; that is U1's.)
const PreviewWindow = ({ kind, onClose }) => {
  const [email, setEmail] = useState("cmercado@");
  const windowRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    const first = windowRef.current?.querySelector("input, select, textarea, button");
    first?.focus();
    return () => {
      if (opener && opener.isConnected && typeof opener.focus === "function") {
        opener.focus();
      }
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return ReactDOM.createPortal(
    <div
      ref={windowRef}
      className="modal ui-v2"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ui-parts-window-title"
    >
      {kind === "decide" ? (
        <div className="modal-content">
          <h3 id="ui-parts-window-title">Disapprove Leave</h3>
          <div className="message">
            <p>Disapprove this leave request filed by Carlo Mercado?</p>
            <p>Vacation Leave, Dec 21 to Dec 23 (3 days)</p>
          </div>
          <div className="modal-buttons">
            <button
              type="button"
              className="btn modal-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn modal-button danger"
              onClick={onClose}
            >
              Disapprove
            </button>
          </div>
        </div>
      ) : (
        <div className="modal-content">
          <h3 id="ui-parts-window-title">Change email</h3>
          <div className="message">
            <p>The sign-in emails go to this address.</p>
          </div>
          <div className="ui-parts-form">
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-email">Email</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  id="ui-parts-email"
                  type="text"
                  value={email}
                  aria-invalid="true"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>
            <p className="feedback-message error" role="alert">
              Enter a valid email address.
            </p>
          </div>
          <div className="modal-buttons">
            <button
              type="button"
              className="btn modal-button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button type="button" className="btn modal-button" onClick={onClose}>
              Save
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
};

PreviewWindow.propTypes = {
  kind: PropTypes.oneOf(["decide", "form"]).isRequired,
  onClose: PropTypes.func.isRequired,
};

const UiParts = () => {
  const [page, setPage] = useState(1);
  const [leaveType, setLeaveType] = useState("");
  const [tab, setTab] = useState("leave");
  const [search, setSearch] = useState("");
  const [windowKind, setWindowKind] = useState(null);
  const closeWindow = useCallback(() => setWindowKind(null), []);

  return (
    <div className="ui-v2 ui-parts-page">
      <style>{PREVIEW_CSS}</style>
      <div className="ui-parts-inner">
        <header className="data-card ui-parts-section">
          <div>
            <h1>Design system parts</h1>
            <p className="ui-parts-lead">
              Development only (npm run dev). Every part below is drawn inside the
              ui-v2 switch. No page of the portal uses these parts yet, apart from
              the sign-in page, so every page still looks as before.
            </p>
          </div>
          <nav className="ui-parts-nav" aria-label="Parts">
            <a href="#ui-parts-type">Type</a>
            <a href="#ui-parts-buttons">Buttons</a>
            <a href="#ui-parts-fields">Fields</a>
            <a href="#ui-parts-cards">Cards</a>
            <a href="#ui-parts-table">Tables</a>
            <a href="#ui-parts-window">Windows</a>
            <a href="#ui-parts-badges">Badges and messages</a>
            <a href="#ui-parts-tabs">Tabs and step trail</a>
          </nav>
          <p className="ui-parts-caption">
            Press Tab to see the focus ring on buttons, links, tabs and fields.
          </p>
        </header>

        <section id="ui-parts-type" className="data-card ui-parts-section">
          <h2>Type</h2>
          <h1>Page title, 22</h1>
          <h2>Window title, 18</h2>
          <h3>Card title, 16</h3>
          <p className="ui-parts-text">
            Body text, 14. A link looks like{" "}
            <a href="#ui-parts-buttons">this link to the buttons</a>.
          </p>
          <p className="password-rule">Hint text, 13</p>
          <p className="data-title">Small label, 12</p>
        </section>

        <section id="ui-parts-buttons" className="data-card ui-parts-section">
          <h2>Buttons</h2>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">Every kind (hover each one)</p>
            <div className="ui-parts-row">
              <button type="button" className="btn">
                <IconPlus stroke={2} />
                Add Employee
              </button>
              <button type="button" className="btn secondary">
                <IconProgressCheck stroke={2} />
                Approve Employees
              </button>
              <button type="button" className="btn secondary">
                Cancel
              </button>
              <button type="button" className="btn danger">
                Disapprove
              </button>
              <button type="button" className="btn danger outline">
                Disapprove
              </button>
              <button type="button" className="btn quiet">
                View Details
              </button>
              <button
                type="button"
                className="btn icon-only"
                aria-label="More actions"
              >
                <IconDotsVertical stroke={2} />
              </button>
            </div>
          </div>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">Small (table rows, the pager)</p>
            <div className="ui-parts-row">
              <button type="button" className="btn small">
                Approve
              </button>
              <button type="button" className="btn small secondary">
                Edit
              </button>
              <button type="button" className="btn small danger outline">
                Disapprove
              </button>
              <button
                type="button"
                className="btn small icon-only"
                aria-label="More actions"
              >
                <IconDotsVertical stroke={2} />
              </button>
            </div>
          </div>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">Disabled (every kind)</p>
            <div className="ui-parts-row">
              <button type="button" className="btn" disabled>
                Add Employee
              </button>
              <button type="button" className="btn secondary" disabled>
                Cancel
              </button>
              <button type="button" className="btn danger" disabled>
                Disapprove
              </button>
              <button type="button" className="btn danger outline" disabled>
                Disapprove
              </button>
              <button type="button" className="btn quiet" disabled>
                View Details
              </button>
              <button
                type="button"
                className="btn icon-only"
                aria-label="More actions"
                disabled
              >
                <IconDotsVertical stroke={2} />
              </button>
              {/* Deliberately class only, as on Add Employee: it stays clickable
                  and reachable with Tab, so the form can say why */}
              <button type="button" className="btn modal-button disabled">
                Save (class only, as on Add Employee)
              </button>
            </div>
          </div>
        </section>

        <section id="ui-parts-fields" className="data-card ui-parts-section">
          <h2>Fields</h2>
          <div className="ui-parts-grid">
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-first-name">First Name</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  id="ui-parts-first-name"
                  type="text"
                  placeholder="First Name"
                />
              </div>
            </div>
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-password">Password</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input id="ui-parts-password" type="password" />
              </div>
              <p className="password-rule">{PASSWORD_HINT}</p>
            </div>
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-basic-pay">Basic Pay</label>
              </div>
              <div className="input-group-signup">
                <input
                  id="ui-parts-basic-pay"
                  type="text"
                  value="25,000.00"
                  disabled
                  readOnly
                />
              </div>
            </div>
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-email-field">Email</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  id="ui-parts-email-field"
                  type="text"
                  defaultValue="cmercado@"
                  aria-invalid="true"
                />
              </div>
            </div>
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-start">Start date</label>
              </div>
              <div className="input-group-signup">
                <input id="ui-parts-start" type="date" />
              </div>
            </div>
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="ui-parts-gender">Gender</label>
              </div>
              <select id="ui-parts-gender" defaultValue="">
                <option value="" disabled>
                  Select gender
                </option>
                <option>Male</option>
                <option>Female</option>
              </select>
            </div>
            <div className="input-container">
              <div className="label-container">
                <span>Leave Type</span>
              </div>
              <Dropdown
                options={LEAVE_TYPES}
                placeholder="Select leave type"
                value={leaveType}
                onSelect={setLeaveType}
              />
            </div>
            <div className="input-container">
              <div className="label-container">
                <span>Search</span>
              </div>
              <div className="search-container">
                <span className="icon-container">
                  <IconSearch stroke={2} className="icon" />
                </span>
                <input
                  type="text"
                  aria-label="Search employees"
                  placeholder="Search employees"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </div>
          <div className="input-container">
            <div className="label-container">
              <label htmlFor="ui-parts-reason">Reason</label>
            </div>
            <textarea id="ui-parts-reason" rows={3} placeholder="Reason" />
          </div>
          <label className="ui-parts-row">
            <input type="checkbox" defaultChecked />
            <span className="ui-parts-text">Filing</span>
          </label>
          <p className="feedback-message error" role="alert">
            Enter a valid email address.
          </p>
        </section>

        <section id="ui-parts-cards" className="ui-parts-section">
          <div className="data-card-container">
            <div className="data-card">
              <div className="data-title">Total employees</div>
              <div className="data-value">12</div>
            </div>
            <div className="data-card">
              <div className="data-title">Total Regular Employees</div>
              <div className="data-value">8</div>
            </div>
            <div className="data-card">
              <div className="data-title">Total Probationary Employees</div>
              <div className="data-value">4</div>
            </div>
          </div>
        </section>

        <section id="ui-parts-table" className="data-card ui-parts-section">
          <h2>Tables</h2>
          <p className="ui-parts-caption">
            A long leave type wraps onto a second line; the third row is selected;
            narrow the window to see the table scroll inside its card.
          </p>
          <div className="table ui-parts-filing-table">
            <div className="table-header">
              <article className="table-header-container">
                <p>Employee Name</p>
              </article>
              <article className="table-header-container">
                <p>Leave Type</p>
              </article>
              <article className="table-header-container">
                <p>Dates</p>
              </article>
              <article className="table-header-container numeric">
                <p>Days</p>
              </article>
              <article className="table-header-container">
                <p>Status</p>
              </article>
            </div>
            {FILINGS.map((filing, index) => (
              <div
                key={filing.id}
                className={`table-content${index === 2 ? " selected-row" : ""}`}
              >
                <article className="table-content-container">
                  <p>{filing.name}</p>
                </article>
                <article className="table-content-container">
                  <p>{filing.type}</p>
                </article>
                <article className="table-content-container">
                  <p>{filing.dates}</p>
                </article>
                <article className="table-content-container numeric">
                  <p>{filing.days}</p>
                </article>
                <article className="table-content-container">
                  <span className="badge" data-status={filing.status}>
                    {filing.status}
                  </span>
                </article>
              </div>
            ))}
          </div>
          <Pagination currentPage={page} totalPages={2} onPageChange={setPage} />

          <p className="ui-parts-caption">A real table, in its card</p>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th className="numeric">Months</th>
                  <th className="numeric">Basic pay total</th>
                  <th className="numeric">13th month</th>
                </tr>
              </thead>
              <tbody>
                {THIRTEENTH.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td className="numeric">{row.months}</td>
                    <td className="numeric">{row.total}</td>
                    <td className="numeric">{row.pay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="ui-parts-caption">An empty table</p>
          <div className="table ui-parts-empty-table">
            <div className="table-header">
              <article className="table-header-container">
                <p>Employee ID</p>
              </article>
              <article className="table-header-container">
                <p>Name</p>
              </article>
              <article className="table-header-container">
                <p>Department</p>
              </article>
            </div>
            <p className="no-data">No employees found.</p>
          </div>
        </section>

        <section id="ui-parts-window" className="data-card ui-parts-section">
          <h2>Windows</h2>
          <div className="ui-parts-row">
            <button
              type="button"
              className="btn danger outline"
              onClick={() => setWindowKind("decide")}
            >
              Open the Disapprove window
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setWindowKind("form")}
            >
              Open a window with a form
            </button>
          </div>
        </section>

        <section id="ui-parts-badges" className="data-card ui-parts-section">
          <h2>Badges and messages</h2>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">The five tones (data-tone)</p>
            <div className="ui-parts-row">
              {TONES.map((tone) => (
                <span key={tone} className="badge" data-tone={tone}>
                  {tone}
                </span>
              ))}
            </div>
          </div>
          {STATUS_TONES.map((group) => (
            <div key={group.tone} className="ui-parts-group">
              <p className="ui-parts-caption">{group.tone} (data-status)</p>
              <div className="ui-parts-row">
                {group.statuses.map((status) => (
                  <span key={status} className="badge" data-status={status}>
                    {status}
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div className="ui-parts-group">
            <p className="ui-parts-caption">
              A status not named in status.css is grey; another employment type
              says data-tone=&quot;info&quot;
            </p>
            <div className="ui-parts-row">
              <span className="badge" data-status="On Hold">
                On Hold
              </span>
              <span className="badge" data-tone="info">
                Contractual
              </span>
            </div>
          </div>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">The three message boxes</p>
            <p className="feedback-message success">
              Approved. Now at step 2 of 3.
            </p>
            <p className="feedback-message warning">
              Showing only active employees whose pay needs an update (3).
            </p>
            <p className="feedback-message error">Enter a valid email address.</p>
          </div>
        </section>

        <section id="ui-parts-tabs" className="data-card ui-parts-section">
          <h2>Tabs and step trail</h2>
          <div className="tabs" role="group" aria-label="Kinds of request">
            {TABS.map((one) => (
              <button
                key={one.key}
                type="button"
                className={`tab${one.key === tab ? " active" : ""}`}
                aria-pressed={one.key === tab}
                onClick={() => setTab(one.key)}
              >
                {one.label}
                {one.count > 0 && (
                  <span className="tab-count">{one.count}</span>
                )}
              </button>
            ))}
          </div>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">Waiting on you</p>
            <StepTrail steps={TRAIL_WAITING} />
          </div>
          <div className="ui-parts-group">
            <p className="ui-parts-caption">
              Disapproved, returned, waiting and stuck steps
            </p>
            <StepTrail steps={TRAIL_ENDED} />
          </div>
        </section>
      </div>

      {windowKind && (
        <PreviewWindow kind={windowKind} onClose={closeWindow} />
      )}
    </div>
  );
};

export default UiParts;
