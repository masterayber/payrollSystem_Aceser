import { useState, useContext, useEffect, useCallback } from "react";
import { formatDate, formatFullMonthDate } from "../../utils/dateFormatter";
import LeaveModal from "../../components/Modals/Filing/Leave/LeaveModal";
import OvertimeModal from "../../components/Modals/Filing/Overtime/OvertimeModal";
import DeleteModal from "../../components/Modals/Delete/DeleteModal";
import { IconPlus } from "@tabler/icons-react";
import "../../styles/UserCSS/Filing.css";
import "../../styles/UserCSS/Approvals.css";
import API from "../../api";
import { FilingContext } from "../../context/FilingContext";
import { UserContext } from "../../context/UserContext";
import {
  VIEW_AS_TEXT,
  canChangeFilings,
  filingListPath,
  leaveCreditsPath,
} from "../../utils/viewAs";
import ConfirmedMessageModal from "../../components/Modals/Confirmed/ConfirmedMessageModal";
import { daysText, monthName } from "../../utils/leaveCredits";
import { refusalText } from "../../utils/feedback";
import {
  FILING_TEXT,
  canEditFiling,
  filerLines,
} from "../../utils/filingApprovals";

// The filings of one of the filer's own lists, by id
const byId = (filings) =>
  Object.fromEntries(
    (Array.isArray(filings) ? filings : []).map((filing) => [
      filing._id,
      filing,
    ]),
  );

// The line under a row: where the filing stands ("Waiting: Celia Navarro (step 2 of
// 2)"), a leave's reliever when it has one, and why Edit is gone. Nothing for a row with
// no lines.
const renderChainRow = (lines) =>
  lines.length > 0 && (
    <article className="table-content-container filing-chain-row">
      {lines.map((line) => (
        <p
          key={line.key}
          className={line.key === "step" ? "filing-chain-line" : undefined}
        >
          {line.text}
        </p>
      ))}
    </article>
  );

const Filing = () => {
  const [isApplyLeaveOpen, setIsApplyLeaveOpen] = useState(false);
  const [isEditLeaveOpen, setIsEditLeaveOpen] = useState(false);
  const [isApplyOvertimeOpen, setIsApplyOvertimeOpen] = useState(false);
  const [isEditOvertimeOpen, setIsEditOvertimeOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isConfirmedModalOpen, setIsConfirmedModalOpen] = useState(false);
  const [userOvertimeLists, setUserOvertimeLists] = useState([]);
  const [selectedLeaveRequest, setSelectedLeaveRequest] = useState(null);
  const [selectedOvertimeRequest, setSelectedOvertimeRequest] = useState(null);
  const [credits, setCredits] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState({
    type: null,
    request: null,
  });
  // A refused delete: its text, shown in the red box of that table's card
  const [deleteError, setDeleteError] = useState({ type: null, text: "" });
  // Where each filing stands on its approval chain, by id: the rows come from
  // FilingContext (as stored); these add the names (who it waits for, the reliever)
  const [chains, setChains] = useState({ leave: {}, overtime: {} });
  const [chainError, setChainError] = useState("");
  const {
    leaveRequests: ownLeaveRequests,
    overtimeRequests: ownOvertimeRequests,
    refreshFilingData,
  } = useContext(FilingContext);

  // See as employee (SA4, utils/viewAs.js): the main account reading this person's
  // page. The rows are the person's own lists (as their sign-in loads them), the steps
  // and credits are read by their id, and Apply, Edit and Delete are not drawn.
  const userContext = useContext(UserContext);
  const canChange = canChangeFilings(userContext);
  const seenUser = canChange ? null : userContext.userData;
  const seenId = seenUser?._id ?? null;
  const userLeaveRequests = seenUser
    ? seenUser.leaveRequests || []
    : ownLeaveRequests;
  const userOvertimeRequests = seenUser
    ? seenUser.overtimeRequests || []
    : ownOvertimeRequests;
  // The seen person's credits could not be read (an employee's own page logs it only)
  const [creditsError, setCreditsError] = useState("");

  // VL and SL balance; reloaded whenever the leave requests change
  const loadCredits = useCallback(async () => {
    try {
      const { data } = await API.get(leaveCreditsPath(seenId));
      setCredits(data);
      setCreditsError("");
    } catch (error) {
      console.error("Error fetching leave credits:", error);
      if (seenId) {
        setCreditsError(refusalText(error, VIEW_AS_TEXT.creditsFailed));
      }
    }
  }, [seenId]);

  // Reloaded with the lists; a failed reload keeps what was read before
  const loadChains = useCallback(async () => {
    try {
      const [leave, overtime] = await Promise.all([
        API.get(filingListPath("leave", seenId)),
        API.get(filingListPath("overtime", seenId)),
      ]);
      setChains({ leave: byId(leave.data), overtime: byId(overtime.data) });
      setChainError("");
    } catch (error) {
      console.error("Error fetching the approval steps:", error);
      setChainError(refusalText(error, FILING_TEXT.stepsLoadFailed));
    }
  }, [seenId]);

  const handleApplyLeave = () => {
    setIsApplyLeaveOpen(true);
  };

  const handleEditLeave = (request) => {
    setSelectedLeaveRequest(request);
    setIsEditLeaveOpen(true);
  };

  const handleApplyOvertime = async () => {
    await handleUserOvertimeLists();
    setIsApplyOvertimeOpen(true);
  };

  const handleEditOvertime = async (request) => {
    setSelectedOvertimeRequest(request);
    await handleUserOvertimeLists("edit");
    setIsEditOvertimeOpen(true);
  };

  const handleDeleteTarget = (request, type) => {
    setDeleteTarget({ type, request });
    setDeleteError({ type: null, text: "" });
    setIsDeleteModalOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget?.request || !deleteTarget?.type) return;

    try {
      const token = localStorage.getItem("token");
      if (!token) {
        alert("No authentication token found. Please log in again.");
        return;
      }

      // API adds the Authorization header; a non-2xx reply throws to the catch below
      await API.delete(
        `/api/filing/${deleteTarget.type}/${deleteTarget.request._id}`,
      );

      setIsDeleteModalOpen(false);
      setDeleteTarget({ type: null, request: null });
      await Promise.all([refreshFilingData(), loadCredits(), loadChains()]);

      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (err) {
      console.error("Failed deleting request:", err);
      setIsDeleteModalOpen(false);
      setDeleteError({
        type: deleteTarget.type,
        text: refusalText(err, "Delete failed"),
      });
      // A request an admin already decided loses its buttons once the list reloads
      if (err.response) {
        refreshFilingData();
        loadChains();
      }
    }
  };

  const handleUserLeaveRequests = async () => {
    await Promise.all([refreshFilingData(), loadCredits(), loadChains()]);
  };

  const handleUserOvertimeRequests = async () => {
    await Promise.all([refreshFilingData(), loadChains()]);
  };

  const handleUserOvertimeLists = async (mode = "add") => {
    try {
      const response = await API.get(
        `/api/filing/user-overtime-candidates?mode=${mode}`,
      );
      setUserOvertimeLists(response.data);
    } catch (error) {
      console.error("Error fetching overtime candidates:", error);
    }
  };

  const closeConfirmed = () => {
    setIsConfirmedModalOpen(false);
  };

  useEffect(() => {
    // Seen as the person: their lists came with them; the main account's own are empty
    if (!seenId) refreshFilingData();
    loadCredits();
    loadChains();
  }, [seenId, refreshFilingData, loadCredits, loadChains]);

  const leavePendingCount = userLeaveRequests.filter(
    (request) => request.status === "Pending",
  ).length;

  const overtimePendingCount = userOvertimeRequests.filter(
    (request) => request.status === "Pending",
  ).length;

  return (
    <div className="main-content employee-filing-page ui-v2">
      <div className="data-card-container filing-summary-grid">
        {credits && (
          <>
            <div className="data-card filing-metric-card">
              <div className="message-container">
                <div className="data-title">Vacation Leave Left</div>
                <div className="data-value">{credits.vacation.available}</div>
                <div className="data-note">
                  {daysText(credits.vacation.earned)} earned,{" "}
                  {credits.vacation.used} used, {credits.vacation.pending}{" "}
                  pending
                </div>
              </div>
            </div>

            <div className="data-card filing-metric-card">
              <div className="message-container">
                <div className="data-title">
                  Sick Leave Left ({monthName(credits.sick.month)})
                </div>
                <div className="data-value">{credits.sick.available}</div>
                <div className="data-note">
                  {daysText(credits.sick.earned)} this month,{" "}
                  {credits.sick.used} used, {credits.sick.pending} pending
                </div>
              </div>
            </div>
          </>
        )}

        <div className="data-card filing-metric-card">
          <div className="message-container">
            <div className="data-title">Pending Leave Requests</div>
            <div className="data-value">{leavePendingCount}</div>
          </div>
        </div>

        <div className="data-card filing-metric-card">
          <div className="message-container">
            <div className="data-title">Pending Overtime Requests</div>
            <div className="data-value">{overtimePendingCount}</div>
          </div>
        </div>
      </div>

      {creditsError && <p className="feedback-message error">{creditsError}</p>}

      {canChange && (
        <div className="application-container">
          <div className="leave-application">
            <p>Application for Leave</p>
            <button
              type="button"
              className="btn apply-button"
              onClick={() => handleApplyLeave()}
            >
              <IconPlus stroke={2} />
              Apply
            </button>
          </div>

          <div className="overtime-application">
            <p>Application for Overtime</p>
            <button
              type="button"
              className="btn apply-button"
              onClick={() => handleApplyOvertime()}
            >
              <IconPlus stroke={2} />
              Apply
            </button>
          </div>
        </div>
      )}

      {chainError && <p className="feedback-message error">{chainError}</p>}

      <div className="table-container filing-table-card">
        <div className="table-title">
          <p>Leave Requests</p>
        </div>
        {deleteError.type === "leave" && (
          <p className="feedback-message error">{deleteError.text}</p>
        )}
        <div className="table filing-table filing-leave-table">
          <div className="table-header">
            <article className="table-header-container">
              <p>Date Filed</p>
            </article>
            <article className="table-header-container">
              <p>Date Requested</p>
            </article>
            <article className="table-header-container">
              <p>Leave Type</p>
            </article>
            <article className="table-header-container">
              <p>Details</p>
            </article>
            <article className="table-header-container">
              <p>Status</p>
            </article>
            <article className="table-header-container">
              <p>Action</p>
            </article>
          </div>
          {userLeaveRequests.length === 0 ? (
            <div className="table-content filing-empty-row">
              <article className="table-content-container">
                <h6 className="no-data filing-empty-state">
                  No leave requests found.
                </h6>
              </article>
            </div>
          ) : (
            userLeaveRequests.map((user) => {
              // As read with its chain, once that has loaded; else as stored
              const chain = chains.leave[user._id];
              return (
                <div key={user._id} className="table-content">
                  <article className="table-content-container">
                    <p>{formatDate(user.appliedAt)}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{formatDate(user.startDate, user.endDate)}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{user.leaveType}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{user.leaveDetails}</p>
                  </article>
                  <article className="table-content-container">
                    <span
                      className="filing-status badge"
                      data-status={user.status}
                    >
                      {user.status}
                    </span>
                  </article>
                  {renderChainRow(chain ? filerLines(chain) : [])}
                  <article className="table-content-container">
                    {canChange && user.status === "Pending" && (
                      <>
                        {/* No Edit once a step approved it: the server refuses it (409) */}
                        {canEditFiling(chain ?? user) && (
                          <button
                            className="btn action-button secondary small"
                            type="button"
                            aria-label={`Edit ${user.leaveType} leave request`}
                            title="Edit leave request"
                            onClick={() =>
                              handleEditLeave({
                                ...user,
                                relieverName: chain?.relieverName,
                              })
                            }
                          >
                            Edit
                          </button>
                        )}
                        <button
                          className="btn action-button secondary small"
                          type="button"
                          aria-label={`Delete ${user.leaveType} leave request`}
                          title="Delete leave request"
                          onClick={() => handleDeleteTarget(user, "leave")}
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </article>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="table-container filing-table-card">
        <div className="table-title">
          <p>Overtime Application</p>
        </div>
        {deleteError.type === "overtime" && (
          <p className="feedback-message error">{deleteError.text}</p>
        )}
        <div className="table filing-table filing-overtime-table">
          <div className="table-header">
            <article className="table-header-container">
              <p>Date</p>
            </article>
            <article className="table-header-container">
              <p>Start</p>
            </article>
            <article className="table-header-container">
              <p>End</p>
            </article>
            <article className="table-header-container">
              <p>Details</p>
            </article>
            <article className="table-header-container">
              <p>Status</p>
            </article>
            <article className="table-header-container">
              <p>Action</p>
            </article>
          </div>

          {userOvertimeRequests.length === 0 ? (
            <div className="table-content filing-empty-row">
              <article className="table-content-container">
                <h6 className="no-data filing-empty-state">
                  No overtime requests found.
                </h6>
              </article>
            </div>
          ) : (
            userOvertimeRequests.map((overtime) => {
              const chain = chains.overtime[overtime._id];
              return (
                <div key={overtime._id} className="table-content">
                  <article className="table-content-container">
                    <p>{formatDate(overtime.selectedOvertime)}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{overtime.start}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{overtime.end}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{overtime.overtimeDetails}</p>
                  </article>
                  <article className="table-content-container">
                    <span
                      className="filing-status badge"
                      data-status={overtime.status}
                    >
                      {overtime.status}
                    </span>
                  </article>
                  {renderChainRow(chain ? filerLines(chain) : [])}
                  <article className="table-content-container">
                    {/* Only waiting requests can change; the server refuses the rest (409) */}
                    {canChange && overtime.status === "Pending" && (
                      <>
                        {canEditFiling(chain ?? overtime) && (
                          <button
                            className="btn action-button secondary small"
                            type="button"
                            aria-label="Edit overtime request"
                            title="Edit overtime request"
                            onClick={() => handleEditOvertime(overtime)}
                          >
                            Edit
                          </button>
                        )}
                        <button
                          className="btn action-button secondary small"
                          type="button"
                          aria-label="Delete overtime request"
                          title="Delete overtime request"
                          onClick={() =>
                            handleDeleteTarget(overtime, "overtime")
                          }
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </article>
                </div>
              );
            })
          )}
        </div>
      </div>

      {isApplyLeaveOpen && (
        <LeaveModal
          mode="add"
          credits={credits}
          onClose={() => setIsApplyLeaveOpen(false)}
          onUpdateLeaveRequests={handleUserLeaveRequests}
        />
      )}

      {isEditLeaveOpen && selectedLeaveRequest && (
        <LeaveModal
          mode="edit"
          request={selectedLeaveRequest}
          onClose={() => {
            setIsEditLeaveOpen(false);
            setSelectedLeaveRequest(null);
          }}
          onUpdateLeaveRequests={handleUserLeaveRequests}
        />
      )}

      {isApplyOvertimeOpen && (
        <OvertimeModal
          mode="add"
          overtimeList={userOvertimeLists}
          onClose={() => setIsApplyOvertimeOpen(false)}
          onUpdateOvertimeRequests={handleUserOvertimeRequests}
        />
      )}

      {isEditOvertimeOpen && selectedOvertimeRequest && (
        <OvertimeModal
          mode="edit"
          request={selectedOvertimeRequest}
          overtimeList={userOvertimeLists}
          onClose={() => {
            setIsEditOvertimeOpen(false);
            setSelectedOvertimeRequest(null);
          }}
          onUpdateOvertimeRequests={handleUserOvertimeRequests}
        />
      )}

      {isDeleteModalOpen && (
        <DeleteModal
          title={
            deleteTarget.type === "leave"
              ? "Delete Leave Application"
              : "Delete Overtime Application"
          }
          message={
            deleteTarget.type === "leave"
              ? `Are you sure you want to delete this ${deleteTarget.request?.leaveType || "leave"} request? This action cannot be undone.`
              : `Are you sure you want to delete this overtime request for ${formatFullMonthDate(deleteTarget.request?.selectedOvertime) || "this request"}? This action cannot be undone.`
          }
          onClose={() => setIsDeleteModalOpen(false)}
          onConfirm={handleConfirmDelete}
          confirmText="Yes"
          cancelText="No"
        />
      )}

      {isConfirmedModalOpen && (
        <ConfirmedMessageModal
          message="Request deleted successfully."
          onClose={closeConfirmed}
        />
      )}
    </div>
  );
};

export default Filing;
