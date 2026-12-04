import { useCallback, useEffect, useMemo, useState } from "react";
import PropTypes from "prop-types";
import API from "../../../api";
import { refusalText } from "../../../utils/feedback";
import {
  APPROVERS_TEXT,
  LINK_LABELS,
  approverCell,
  departmentOptions,
  filterGroups,
  linkBody,
  linkChoices,
  relieverCell,
  savedText,
} from "../../../utils/approvers";
import "./AdminApproversSettings.css";

// The red resigned note under a name (decision 4)
const ResignedNote = ({ text }) =>
  text ? <span className="approvers-resigned">{text}</span> : null;

ResignedNote.propTypes = { text: PropTypes.string };

// The Approver or Default reliever cell: a picker that saves on change, or the words
// when there is none (own record, head, Board, nobody to pick)
const LinkCell = ({ row, cell, field, candidates, busy, onPick }) => {
  if (cell.mode !== "pick") {
    return (
      <div className="approvers-cell">
        <span className={cell.mode === "fixed" ? "approvers-muted" : ""}>
          {cell.text}
        </span>
        <ResignedNote text={cell.note} />
      </div>
    );
  }

  return (
    <div className="approvers-cell">
      <select
        className="approvers-select"
        aria-label={`${LINK_LABELS[field]} for ${row.name}`}
        value={cell.person ? String(cell.person.userId) : ""}
        disabled={busy}
        onChange={(event) => onPick(row, field, event.target.value)}
      >
        {linkChoices(row, candidates, field).map((choice) => (
          <option
            key={choice.value || "none"}
            value={choice.value}
            disabled={choice.disabled}
          >
            {choice.label}
          </option>
        ))}
      </select>
      <ResignedNote text={cell.note} />
    </div>
  );
};

LinkCell.propTypes = {
  row: PropTypes.object.isRequired,
  cell: PropTypes.object.isRequired,
  field: PropTypes.oneOf(["approver", "reliever"]).isRequired,
  candidates: PropTypes.arrayOf(PropTypes.object).isRequired,
  busy: PropTypes.bool.isRequired,
  onPick: PropTypes.func.isRequired,
};

// Settings > Approvers: each active employee's approver and default reliever, one row
// each, grouped by department with the Board last. The default reliever also acts for
// the employee on approvals while they are on leave. The tab is offered only with the
// Approvers tick (the main account always), and every route here refuses anyone else;
// refusals show in the red box.
const AdminApproversSettings = () => {
  const [rows, setRows] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [success, setSuccess] = useState("");
  // Counts the saves, so each save's green or red box is drawn afresh (and fades in)
  // even when its words are the same as the last one's
  const [saveCount, setSaveCount] = useState(0);
  const [department, setDepartment] = useState("");
  const [search, setSearch] = useState("");
  // The employee a save is running on
  const [busyId, setBusyId] = useState("");

  const loadRows = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const { data } = await API.get("/api/approvers");
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setCandidates(Array.isArray(data?.candidates) ? data.candidates : []);
    } catch (error) {
      setLoadError(refusalText(error, APPROVERS_TEXT.loadFailed));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const groups = useMemo(
    () => filterGroups(rows, { department, search }),
    [rows, department, search],
  );
  const departments = useMemo(() => departmentOptions(rows), [rows]);
  // A department filter that is no longer in the list shows every department
  const departmentValue = departments.some(
    (option) => option.value === department,
  )
    ? department
    : "";

  // An approver or default reliever picked: saved at once, then every row is read
  // again. The last green or red box goes before the save starts.
  const handlePick = async (row, field, value) => {
    if (busyId) return;
    setBusyId(row.userId);
    setActionError("");
    setSuccess("");
    setSaveCount((count) => count + 1);
    try {
      await API.put(`/api/approvers/${row.userId}`, linkBody(field, value));
      setSuccess(savedText(row, field, { cleared: !value }));
      await loadRows();
    } catch (error) {
      setActionError(refusalText(error, APPROVERS_TEXT.saveFailed));
    } finally {
      setBusyId("");
    }
  };

  // A green line about a row that may now be filtered away goes with the change
  const handleDepartmentChange = (event) => {
    setDepartment(event.target.value);
    setSuccess("");
  };

  const handleSearchChange = (event) => {
    setSearch(event.target.value);
    setSuccess("");
  };

  const filtered = Boolean(departmentValue || search.trim());

  return (
    <div className="settings-content approvers-settings">
      <div className="setting-tab">
        <div className="setting-tab-title">
          <p>{APPROVERS_TEXT.title}</p>
        </div>
        <p className="approvers-intro">{APPROVERS_TEXT.intro}</p>

        <div className="approvers-filters">
          <label className="approvers-filter">
            <span>Department</span>
            <select
              value={departmentValue}
              onChange={handleDepartmentChange}
            >
              {departments.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="approvers-filter approvers-search">
            <span>Search</span>
            <input
              type="search"
              value={search}
              placeholder="Name or employee ID"
              onChange={handleSearchChange}
            />
          </label>
        </div>

        {loadError && (
          <div className="feedback-message error approvers-load-error">
            <span>{loadError}</span>
            <button
              type="button"
              className="approvers-action"
              onClick={loadRows}
              disabled={loading}
            >
              Retry
            </button>
          </div>
        )}

        {/* The space for a save's green or red box is kept, so the table doesn't move
            down when one appears */}
        <div className="approvers-notice-slot">
          {actionError && (
            <p
              key={`error-${saveCount}`}
              className="feedback-message error approvers-notice"
              role="alert"
            >
              {actionError}
            </p>
          )}

          {success && (
            <p
              key={`success-${saveCount}`}
              className="feedback-message success approvers-notice"
              role="status"
            >
              {success}
            </p>
          )}
        </div>

        {loading && rows.length === 0 && (
          <p className="approvers-empty">{APPROVERS_TEXT.loading}</p>
        )}

        {!loading && !loadError && rows.length === 0 && (
          <p className="approvers-empty">{APPROVERS_TEXT.noEmployees}</p>
        )}

        {rows.length > 0 && filtered && groups.length === 0 && (
          <p className="approvers-empty">{APPROVERS_TEXT.noMatch}</p>
        )}

        {groups.length > 0 && (
          <div className="approvers-table-wrap">
            <table className="approvers-table">
              <colgroup>
                <col className="approvers-col-employee" />
                <col className="approvers-col-approver" />
                <col className="approvers-col-reliever" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Employee</th>
                  <th scope="col">{LINK_LABELS.approver}</th>
                  <th scope="col">{LINK_LABELS.reliever}</th>
                </tr>
              </thead>
              {groups.map((group) => (
                <tbody key={group.key}>
                  <tr className="approvers-group">
                    <th scope="colgroup" colSpan={3}>
                      {group.label}
                      <span className="approvers-count">
                        {group.rows.length}
                      </span>
                    </th>
                  </tr>
                  {group.rows.map((row) => {
                    const busy = Boolean(busyId);
                    return (
                      <tr
                        key={row.userId}
                        className={row.ownRecord ? "own-record" : ""}
                      >
                        <td className="approvers-employee">
                          <span className="approvers-name">{row.name}</span>
                          <span className="approvers-detail">
                            {[row.employeeId, row.position]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {row.ownRecord && (
                            <span className="approvers-own-note">
                              {APPROVERS_TEXT.ownRecord}
                            </span>
                          )}
                        </td>
                        <td>
                          <LinkCell
                            row={row}
                            cell={approverCell(row, candidates)}
                            field="approver"
                            candidates={candidates}
                            busy={busy}
                            onPick={handlePick}
                          />
                        </td>
                        <td>
                          <LinkCell
                            row={row}
                            cell={relieverCell(row, candidates)}
                            field="reliever"
                            candidates={candidates}
                            busy={busy}
                            onPick={handlePick}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminApproversSettings;
