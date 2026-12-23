import { useState, useEffect } from "react";
import PropTypes from "prop-types";
import "../Modal.css";
import ConfirmModal from "../Confirm/ConfirmModal";
import ConfirmedMessageModal from "../Confirmed/ConfirmedMessageModal";
import { format } from "date-fns";
import API from "../../../api";
import { refusalText } from "../../../utils/feedback";

// Brings the red box into view when it appears
const scrollToBox = (box) => box?.scrollIntoView({ block: "nearest" });

const ApproveEmployeeModal = ({ onClose, onUpdateEmployee }) => {
  const [pendingUsers, setPendingUsers] = useState([]);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);
  // Who was approved, for the success message
  const [approvedUser, setApprovedUser] = useState(null);
  const [isApproving, setIsApproving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const fetchPendingUsers = async () => {
      try {
        const response = await API.get("/api/auth/pending-users");
        setPendingUsers(response.data);
      } catch (error) {
        console.error("Error fetching pending employees:", error);
      }
    };

    fetchPendingUsers();
  }, []);

  const handleApprove = async (user) => {
    if (isApproving) return;

    setIsApproving(true);
    try {
      await API.put(`/api/auth/users/${user._id}/status`, { status: "Active" });
      setPendingUsers((prev) => prev.filter(({ _id }) => _id !== user._id));
      await onUpdateEmployee();

      setTimeout(() => setApprovedUser(user), 300);
    } catch (error) {
      console.error("Error approving employee:", error);
      setErrorMessage(refusalText(error, "Could not approve the employee."));
    } finally {
      setIsConfirmModalOpen(false);
      setIsApproving(false);
    }
  };

  // Can't be closed while the approval is being saved
  const closeConfirm = () => {
    if (!isApproving) setIsConfirmModalOpen(false);
  };

  const handleConfirmApprove = (user) => {
    setErrorMessage("");
    setSelectedUser(user);
    setIsConfirmModalOpen(true);
  };

  return (
    <div className="modal ui-v2">
      <div className="modal-content employee-modal-content">
        <h3>Approve User</h3>
        {errorMessage && (
          <p className="feedback-message error" role="alert" ref={scrollToBox}>
            {errorMessage}
          </p>
        )}
        <div className="table-modal employee-modal-table table">
          <div className="table-header">
            <article className="table-header-container">
              <p>First Name</p>
            </article>
            <article className="table-header-container">
              <p>Last Name</p>
            </article>
            <article className="table-header-container">
              <p>Email</p>
            </article>
            <article className="table-header-container">
              <p>Date Created</p>
            </article>
            <article className="table-header-container">
              <p>Action</p>
            </article>
          </div>

          {pendingUsers.length > 0 ? (
            pendingUsers.map((user) => (
              <div className="table-content" key={user._id}>
                <article className="table-content-container">
                  <p>{user.firstName}</p>
                </article>
                <article className="table-content-container">
                  <p>{user.lastName}</p>
                </article>
                <article className="table-content-container">
                  <p>{user.email}</p>
                </article>
                <article className="table-content-container">
                  <p>
                    {user.createdAt
                      ? format(new Date(user.createdAt), "MMM dd, yyyy hh:mm a")
                      : "N/A"}
                  </p>
                </article>
                <article className="table-content-container">
                  <button
                    className="btn approve-button small"
                    onClick={() => handleConfirmApprove(user)}
                  >
                    Approve
                  </button>
                </article>
              </div>
            ))
          ) : (
            <p className="no-data">No pending users found.</p>
          )}
        </div>

        <div className="modal-buttons">
          <button onClick={onClose} className="btn modal-button secondary">
            Close
          </button>
        </div>
      </div>
      {isConfirmModalOpen && selectedUser && (
        <ConfirmModal
          title="Confirm Approval"
          message={`Are you sure you want to approve ${selectedUser.firstName} ${selectedUser.lastName}?`}
          onClose={closeConfirm}
          onConfirm={() => handleApprove(selectedUser)}
          confirmText={isApproving ? "Approving..." : "Approve"}
        />
      )}

      {approvedUser && (
        <ConfirmedMessageModal
          message={`Employee ${approvedUser.firstName} ${approvedUser.lastName} has been successfully approved!`}
          onClose={() => setApprovedUser(null)}
        />
      )}
    </div>
  );
};

ApproveEmployeeModal.propTypes = {
  onClose: PropTypes.func.isRequired,
  onUpdateEmployee: PropTypes.func.isRequired,
};

export default ApproveEmployeeModal;
