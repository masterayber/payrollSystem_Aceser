import { useState } from "react";
import "../Modal.css";
import PropTypes from "prop-types";
import CancelModal from "../Cancel/CancelModal";
import ConfirmModal from "../Confirm/ConfirmModal";
import ConfirmedMessageModal from "../Confirmed/ConfirmedMessageModal";
import API from "../../../api";
import {
  attendanceRefusalText,
  timeBoxesMessage,
  timeBoxValue,
  typedTimeValue,
} from "../../../utils/attendanceEdit";

const EditEmployeeAttendanceModal = ({
  employee,
  onClose,
  onUpdateAttendance,
}) => {
  // The boxes open with the stored times ("07:55:00"); empty when there is none
  const initialAttendance = {
    timeIn: timeBoxValue(employee.timeIn),
    timeOut: timeBoxValue(employee.timeOut),
  };

  const [editedAttendance, setEditedAttendance] = useState(initialAttendance);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isConfirmedModalOpen, setIsConfirmedModalOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const hasChanges =
    editedAttendance.timeIn !== initialAttendance.timeIn ||
    editedAttendance.timeOut !== initialAttendance.timeOut;

  const handleChange = (e) => {
    const { name, value } = e.target;

    setEditedAttendance((prev) => ({
      ...prev,
      [name]: typedTimeValue(value, prev[name]),
    }));
    // The red message goes as soon as either box is typed in
    setErrorMessage("");
  };

  const handleCancelClick = (e) => {
    e.preventDefault();
    if (hasChanges) {
      setIsCancelModalOpen(true);
    } else {
      onClose();
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    handleConfirmClick();
  };

  // Time In is required; an empty Time Out saves as no time out
  const handleConfirmClick = async () => {
    const message = timeBoxesMessage(editedAttendance);
    setErrorMessage(message);
    if (message) return;
    setIsConfirmModalOpen(true);
  };

  const handleSubmit = async () => {
    try {
      await API.put(`/api/attendance/edit-attendance/${employee._id}`, {
        employeeId: employee._id,
        date: employee.date,
        timeIn: editedAttendance.timeIn,
        timeOut: editedAttendance.timeOut,
      });

      setIsConfirmModalOpen(false);
      if (onUpdateAttendance) await onUpdateAttendance();
      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (error) {
      console.error("Error updating attendance:", error);
      // The server's own words ("Time out must be later than Time in") when it sent any
      setErrorMessage(attendanceRefusalText(error));
      setIsConfirmModalOpen(false);
    }
  };

  const handleCancel = () => {
    setIsCancelModalOpen(false);
    onClose();
  };

  return (
    <div className="modal ui-v2">
      <div className="modal-content">
        <h3>Edit Attendance</h3>
        <form onSubmit={handleFormSubmit} className="form-container">
          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>First Name</label>
              </div>
              <div className="input-group-signup">
                <input type="text" value={employee.firstName} disabled />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Last Name</label>
              </div>
              <div className="input-group-signup">
                <input type="text" value={employee.lastName} disabled />
              </div>
            </div>
          </div>

          <div className="input-container">
            <div className="label-container">
              <label>Date</label>
            </div>
            <div className="input-group-signup">
              <input type="date" value={employee.date} disabled />
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Time In</label>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="timeIn"
                  placeholder="HH:MM:SS"
                  value={editedAttendance.timeIn}
                  onChange={handleChange}
                  maxLength={8}
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Time Out</label>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="timeOut"
                  placeholder="HH:MM:SS"
                  value={editedAttendance.timeOut}
                  onChange={handleChange}
                  maxLength={8}
                />
              </div>
            </div>
          </div>

          {/* Room for one line of message is always kept, so Cancel and Save stay put */}
          <div className="modal-message-slot" aria-live="polite">
            {errorMessage && (
              <p className="feedback-message error">{errorMessage}</p>
            )}
          </div>

          <div className="modal-buttons">
            <button
              type="button"
              onClick={handleCancelClick}
              className="btn modal-button secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmClick}
              className={`btn modal-button ${!hasChanges ? "disabled" : ""}`}
              disabled={!hasChanges}
            >
              Save
            </button>
          </div>
        </form>
      </div>

      {isCancelModalOpen && (
        <CancelModal
          title="Cancel Changes"
          message="Are you sure you want to cancel changes?"
          onClose={() => setIsCancelModalOpen(false)}
          onConfirm={handleCancel}
          cancelText="No"
          confirmText="Yes"
        />
      )}

      {isConfirmModalOpen && (
        <ConfirmModal
          title="Confirm Edit"
          message={`Are you sure you want to save changes?`}
          onClose={() => setIsConfirmModalOpen(false)}
          onConfirm={handleSubmit}
          cancelText="No"
          confirmText="Yes"
        />
      )}

      {isConfirmedModalOpen && (
        <ConfirmedMessageModal
          message="Edit successfully saved!"
          onClose={() => {
            setIsConfirmedModalOpen(false);
            onClose();
          }}
        />
      )}
    </div>
  );
};

export default EditEmployeeAttendanceModal;

EditEmployeeAttendanceModal.propTypes = {
  employee: PropTypes.shape({
    id: PropTypes.string,
    _id: PropTypes.string,
    firstName: PropTypes.string,
    lastName: PropTypes.string,
    date: PropTypes.string,
    timeIn: PropTypes.string,
    timeOut: PropTypes.string,
  }),
  onClose: PropTypes.func.isRequired,
  onUpdateAttendance: PropTypes.func.isRequired,
};
