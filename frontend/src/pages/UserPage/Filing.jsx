import { useState, useContext, useEffect, useCallback } from "react";
import { formatDate, formatFullMonthDate } from "../../utils/dateFormatter";
import LeaveModal from "../../components/Modals/Filing/Leave/LeaveModal";
import OvertimeModal from "../../components/Modals/Filing/Overtime/OvertimeModal";
import DeleteModal from "../../components/Modals/Delete/DeleteModal";
import { IconPlus } from "@tabler/icons-react";
import "../../styles/UserCSS/Filing.css";
import API from "../../api";
import { FilingContext } from "../../context/FilingContext";
import ConfirmedMessageModal from "../../components/Modals/Confirmed/ConfirmedMessageModal";
import { daysText, monthName } from "../../utils/leaveCredits";
import { refusalText } from "../../utils/feedback";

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
  const {
    leaveRequests: userLeaveRequests,
    overtimeRequests: userOvertimeRequests,
    refreshFilingData,
  } = useContext(FilingContext);

  // VL and SL balance; reloaded whenever the leave requests change
  const loadCredits = useCallback(async () => {
    try {
      const { data } = await API.get("/api/filing/leave-credits");
      setCredits(data);
    } catch (error) {
      console.error("Error fetching leave credits:", error);
    }
  }, []);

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
      await Promise.all([refreshFilingData(), loadCredits()]);

      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (err) {
      console.error("Failed deleting request:", err);
      setIsDeleteModalOpen(false);
      setDeleteError({
        type: deleteTarget.type,
        text: refusalText(err, "Delete failed"),
      });
      // A request an admin already decided loses its buttons once the list reloads
      if (err.response) refreshFilingData();
    }
  };

  const handleUserLeaveRequests = async () => {
    await Promise.all([refreshFilingData(), loadCredits()]);
  };

  const handleUserOvertimeRequests = async () => {
    await refreshFilingData();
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
    refreshFilingData();
    loadCredits();
  }, [refreshFilingData, loadCredits]);

  const leavePendingCount = userLeaveRequests.filter(
    (request) => request.status === "Pending",
  ).length;

  const overtimePendingCount = userOvertimeRequests.filter(
    (request) => request.status === "Pending",
  ).length;

  return (
    <div className="main-content employee-filing-page">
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
            userLeaveRequests.map((user) => (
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
                  <span className="filing-status" data-status={user.status}>
                    {user.status}
                  </span>
                </article>
                <article className="table-content-container">
                  {user.status === "Pending" && (
                    <>
                      <button
                        className="btn action-button"
                        type="button"
                        aria-label={`Edit ${user.leaveType} leave request`}
                        title="Edit leave request"
                        onClick={() => handleEditLeave(user)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn action-button"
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
            ))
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
              <p>Time In</p>
            </article>
            <article className="table-header-container">
              <p>Time Out</p>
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
            userOvertimeRequests.map((overtime) => (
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
                  <span className="filing-status" data-status={overtime.status}>
                    {overtime.status}
                  </span>
                </article>
                <article className="table-content-container">
                  {/* Only waiting requests can change; the server refuses the rest (409) */}
                  {overtime.status === "Pending" && (
                    <>
                      <button
                        className="btn action-button"
                        type="button"
                        aria-label="Edit overtime request"
                        title="Edit overtime request"
                        onClick={() => handleEditOvertime(overtime)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn action-button"
                        type="button"
                        aria-label="Delete overtime request"
                        title="Delete overtime request"
                        onClick={() => handleDeleteTarget(overtime, "overtime")}
                      >
                        Delete
                      </button>
                    </>
                  )}
                </article>
              </div>
            ))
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
              ? `Are you sure you want to delete this leave request from ${deleteTarget.request?.leaveType || "this request"}? This action cannot be undone.`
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
