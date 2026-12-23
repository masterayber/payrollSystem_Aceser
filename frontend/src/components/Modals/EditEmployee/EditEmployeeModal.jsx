import { useContext, useState, useEffect } from "react";
import ReactDOM from "react-dom";
import "../Modal.css";
import Dropdown from "../../Dropdown/Dropdown";
import PropTypes from "prop-types";
import ConfirmModal from "../Confirm/ConfirmModal";
import CancelModal from "../Cancel/CancelModal";
import ConfirmedMessageModal from "../Confirmed/ConfirmedMessageModal";
import { IconAlertTriangle, IconCancel, IconCheck } from "@tabler/icons-react";
import DeleteModal from "../Delete/DeleteModal";
import API from "../../../api";
import { manilaToday, toManilaDate } from "../../../utils/cutoff";
import { checkPassword, PASSWORD_HINT } from "../../../utils/password";
import {
  isPayHidden,
  RESTRICTED_LABEL,
  RESTRICTED_TITLE,
} from "../../../utils/payVisibility";
import {
  REQUEST_TEXT,
  canChangePay,
  departmentNote,
  editPayLine,
  payTitle,
  seesPayCard,
} from "../../../utils/payChange";
import { UserContext } from "../../../context/UserContext";
import "../../Restricted/Restricted.css";
import "../../Profile/BasicPayCard.css";

// `canDelete`: show Delete Employee (the main account only; the caller decides,
// so the form needs no user lookup of its own)
// Basic pay (pay change approval, PR C5 decision 1(a)): shown as text and never sent;
// it changes only through a pay change request. `payCard` is the profile's Basic pay
// card reply (null while it is not loaded, or without the Pay Changes tick);
// `onChangePay` opens the "Change basic pay" window over this one.
const EditEmployeeModal = ({
  employee,
  onClose,
  onUpdateEmployee,
  canDelete = false,
  payCard = null,
  onChangePay,
}) => {
  const { userData } = useContext(UserContext);
  // Pay the Super Admin has not shared with this Admin: shown as "Restricted"
  const payHidden = isPayHidden(employee.jobDescription);
  const fullName = `${employee.firstName ?? ""} ${employee.lastName ?? ""}`.trim();
  // The pay as text, with one status line while a pay change is open
  const payLine = editPayLine(employee.jobDescription, payCard);
  // "Change basic pay" / "Set basic pay" while nothing is open (choice k)
  const showsPayButton =
    Boolean(onChangePay) &&
    Boolean(payCard) &&
    !payCard.open &&
    canChangePay(userData, employee._id, employee.jobDescription);
  const needsPayTick =
    !payHidden && !seesPayCard(userData, employee.jobDescription);
  // While a pay change is open the department can't change (the server's lock, rule 21)
  const lockNote = departmentNote(employee.jobDescription, payCard, fullName);
  const [isPasswordResetOpen, setIsPasswordResetOpen] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isConfirmedModalOpen, setIsConfirmedModalOpen] = useState(false);
  const [isDeleted, setIsDeleted] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  // In-form { type, text } message (the checks before saving and server refusals)
  const [message, setMessage] = useState(null);
  const [editEmployee, setEditEmployee] = useState({
    ...employee,
    // Blank keeps the current password; text from the start keeps the box controlled
    password: "",
    gender: employee.gender || "",
    jobDescription: {
      designation: employee.jobDescription.designation || "",
      department: employee.jobDescription.department || "",
      position: employee.jobDescription.position || "",
      employmentType: employee.jobDescription.employmentType || "",
      startDate: employee.jobDescription.startDate
        ? new Date(employee.jobDescription.startDate)
            .toISOString()
            .split("T")[0]
        : "",
      regularizationDate: employee.jobDescription.regularizationDate
        ? toManilaDate(employee.jobDescription.regularizationDate)
        : "",
      vacationLeaveOpening: employee.jobDescription.vacationLeaveOpening ?? 0,
      schedule: {
        timeIn: employee.jobDescription.schedule.timeIn || "",
        timeOut: employee.jobDescription.schedule.timeOut || "",
      },
    },
  });

  const [dropdownOptions, setDropdownOptions] = useState({
    gender: [],
    designations: [],
    departments: [],
    positions: [],
    employmentTypes: [],
  });

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    API.get("/api/dropdownOption")
      .then((response) => setDropdownOptions(response.data))
      .catch((err) => console.error("Failed to fetch dropdowns", err));
  }, []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (
      ["startDate", "regularizationDate", "vacationLeaveOpening"].includes(name)
    ) {
      setEditEmployee((prev) => ({
        ...prev,
        jobDescription: {
          ...prev.jobDescription,
          [name]: value,
        },
      }));
    } else if (name === "timeIn" || name === "timeOut") {
      setEditEmployee((prev) => ({
        ...prev,
        jobDescription: {
          ...prev.jobDescription,
          schedule: {
            ...prev.jobDescription.schedule,
            [name]: value,
          },
        },
      }));
    } else {
      setEditEmployee((prev) => ({
        ...prev,
        [name]: value,
      }));
    }
    setHasChanges(true);
  };

  const handleDropdownChange = (field, value) => {
    if (field === "department") {
      setEditEmployee((prev) => ({
        ...prev,
        jobDescription: {
          ...prev.jobDescription,
          department: value,
          position: "",
        },
      }));
    } else if (field === "employmentType") {
      // A regular employee needs a date of regularization; start with today
      setEditEmployee((prev) => ({
        ...prev,
        jobDescription: {
          ...prev.jobDescription,
          employmentType: value,
          regularizationDate:
            value === "Regular" && !prev.jobDescription.regularizationDate
              ? manilaToday()
              : prev.jobDescription.regularizationDate,
        },
      }));
    } else if (["designation", "position"].includes(field)) {
      setEditEmployee((prev) => ({
        ...prev,
        jobDescription: {
          ...prev.jobDescription,
          [field]: value,
        },
      }));
    } else if (field === "gender") {
      setEditEmployee((prev) => ({
        ...prev,
        gender: value,
      }));
    } else {
      setEditEmployee((prev) => ({
        ...prev,
        [field]: value,
      }));
    }
    setHasChanges(true);
  };

  const handleCancelClick = (e) => {
    e.preventDefault();
    if (hasChanges) {
      setIsCancelModalOpen(true);
    } else {
      onClose();
    }
  };

  const handleDeleteClick = () => {
    setIsDeleteModalOpen(true);
  };

  const handleConfirmClick = async () => {
    if (
      !editEmployee.firstName.trim() ||
      !editEmployee.lastName.trim() ||
      !editEmployee.employeeId.trim()
    ) {
      setMessage({
        type: "error",
        text: "Fill in the first name, last name and Employee ID.",
      });
      return;
    }

    // A typed password is a reset (blank keeps the current one), so only then the rule
    const newPassword = editEmployee.password || "";
    const passwordProblem =
      newPassword.trim() !== "" ? checkPassword(newPassword) : null;
    if (passwordProblem) {
      setMessage({ type: "warning", text: passwordProblem });
      return;
    }
    setMessage(null);

    try {
      const response = await API.post("/api/employee/check-user-exists", {
        email: editEmployee.email,
        username: editEmployee.username,
        employeeId: editEmployee.employeeId,
        excludeId: editEmployee._id,
      });
      const data = response.data;
      const taken = [
        data.email && "Email already exists.",
        data.username && "Username already exists.",
        data.employeeId && "Employee ID already exists.",
      ].filter(Boolean);
      if (taken.length > 0) {
        setMessage({ type: "error", text: taken.join(" ") });
        return;
      }
    } catch (err) {
      console.error("Failed to check user:", err);
      setMessage({
        type: "error",
        text:
          err.response?.data?.message ||
          "Could not check the email, username and Employee ID.",
      });
      return;
    }
    setIsConfirmModalOpen(true);
  };

  const handleCancel = () => {
    setIsCancelModalOpen(false);
    onClose();
  };

  const handleDeleteEmployee = async () => {
    setIsDeleteModalOpen(false);

    try {
      await API.delete(
        `/api/employee/delete-employee/${encodeURIComponent(employee.employeeId)}`,
      );

      // Refresh when the message is closed; the profile page leaves on refresh
      setIsDeleted(true);
      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (error) {
      console.error("Error deleting employee", error);
      setMessage({
        type: "error",
        text: error.response?.data?.message || "Could not delete the employee.",
      });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    // No basic pay is sent: it changes only through a pay change request (C5)
    const payload = {
      ...editEmployee,
      designation: editEmployee.jobDescription.designation,
      department: editEmployee.jobDescription.department,
      position: editEmployee.jobDescription.position,
      employmentType: editEmployee.jobDescription.employmentType,
      startDate: editEmployee.jobDescription.startDate,
      regularizationDate: editEmployee.jobDescription.regularizationDate,
      vacationLeaveOpening: editEmployee.jobDescription.vacationLeaveOpening,
      timeIn: editEmployee.jobDescription.schedule.timeIn,
      timeOut: editEmployee.jobDescription.schedule.timeOut,
    };
    delete payload.jobDescription;

    try {
      await API.put(
        `/api/employee/edit-employee-via-admin/${employee._id}`,
        payload,
      );

      setIsConfirmModalOpen(false);
      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (error) {
      console.error("Error updating employee:", error);
      setIsConfirmModalOpen(false);
      // Any refusal (e.g. "This employee's pay is not shared with you.") stays in the form
      setMessage({
        type: "error",
        text: error.response?.data?.message || "Could not update the employee.",
      });
    }
  };

  return ReactDOM.createPortal(
    <div className="modal ui-v2">
      <div className="modal-content employee-modal-content">
        <h3>Edit Employee</h3>
        <form onSubmit={handleSubmit} className="form-container">
          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>First Name</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="firstName"
                  value={editEmployee.firstName}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Last Name</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="lastName"
                  value={editEmployee.lastName}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Employee ID</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="employeeId"
                  value={editEmployee.employeeId}
                  onChange={handleChange}
                  required
                  disabled
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Gender</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={[...dropdownOptions.gender]}
                value={editEmployee.gender}
                onSelect={(value) => handleDropdownChange("gender", value)}
              />
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Email</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="email"
                  name="email"
                  value={editEmployee.email}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Username</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="username"
                  value={editEmployee.username}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Password</label> <span className="required">*</span>
              </div>
              <div className="password-container">
                <div className="input-group-signup">
                  <input
                    type="password"
                    name="password"
                    value={editEmployee.password}
                    onChange={handleChange}
                    disabled={!isPasswordResetOpen}
                    placeholder={
                      isPasswordResetOpen ? "Enter new password" : ""
                    }
                  />
                </div>
                {isPasswordResetOpen ? (
                  <>
                    <button
                      type="button"
                      className="btn reset-password reset-password-icon secondary"
                      onClick={() => {
                        setIsPasswordResetOpen(false);
                        setEditEmployee({ ...editEmployee, password: "" });
                      }}
                    >
                      <IconCancel stroke={2} size={20} />
                    </button>
                    <button
                      type="button"
                      className="btn reset-password reset-password-icon"
                      onClick={() => {
                        setIsPasswordResetOpen(false);
                      }}
                    >
                      <IconCheck stroke={2} size={20} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn reset-password secondary"
                    onClick={() => setIsPasswordResetOpen(true)}
                  >
                    Reset Password
                  </button>
                )}
              </div>
              {isPasswordResetOpen && (
                <p className="password-rule">{PASSWORD_HINT}</p>
              )}
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Designation</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={[...dropdownOptions.designations]}
                value={editEmployee.jobDescription.designation}
                onSelect={(value) => handleDropdownChange("designation", value)}
              />
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Department</label> <span className="required">*</span>
              </div>
              {lockNote ? (
                <>
                  <p className="pay-text-box" aria-disabled="true">
                    {editEmployee.jobDescription.department}
                  </p>
                  <p className="pay-field-note">{lockNote}</p>
                </>
              ) : (
                <Dropdown
                  options={[...dropdownOptions.departments]}
                  value={editEmployee.jobDescription.department}
                  onSelect={(value) => handleDropdownChange("department", value)}
                />
              )}
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Position</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={
                  editEmployee.jobDescription.department
                    ? [
                        ...(dropdownOptions.positions[
                          editEmployee.jobDescription.department
                        ] || []),
                      ]
                    : ["--Select Position--"]
                }
                value={editEmployee.jobDescription.position}
                onSelect={(value) => handleDropdownChange("position", value)}
              />
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Employment Type</label>{" "}
                <span className="required">*</span>
              </div>
              <Dropdown
                options={[...dropdownOptions.employmentTypes]}
                value={editEmployee.jobDescription.employmentType}
                onSelect={(value) =>
                  handleDropdownChange("employmentType", value)
                }
              />
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Start Date</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="date"
                  name="startDate"
                  value={editEmployee.jobDescription.startDate}
                  onChange={handleChange}
                />
              </div>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Date of Regularization </label>
                {editEmployee.jobDescription.employmentType === "Regular" && (
                  <span className="required">*</span>
                )}
              </div>
              <div className="input-group-signup">
                <input
                  type="date"
                  name="regularizationDate"
                  value={editEmployee.jobDescription.regularizationDate}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <span>Basic Pay (monthly, PHP)</span>
              </div>
              {payHidden ? (
                <div className="input-group-signup">
                  <input
                    type="text"
                    className="restricted-input"
                    value={RESTRICTED_LABEL}
                    title={RESTRICTED_TITLE}
                    aria-label="Basic pay (restricted)"
                    readOnly
                  />
                </div>
              ) : (
                <>
                  <p className="pay-text-box">{payLine}</p>
                  {showsPayButton && (
                    <div className="pay-text-actions">
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={onChangePay}
                      >
                        {payTitle(payCard.kind)}
                      </button>
                    </div>
                  )}
                  {needsPayTick && (
                    <p className="pay-field-note">{REQUEST_TEXT.needsTick}</p>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>VL Opening Balance (days)</label>
              </div>
              <div className="input-group-signup">
                <input
                  type="number"
                  name="vacationLeaveOpening"
                  min="0"
                  step="1"
                  placeholder="0"
                  value={editEmployee.jobDescription.vacationLeaveOpening}
                  onChange={handleChange}
                />
              </div>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Scheduled Time In</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="timeIn"
                  placeholder="HH:MM"
                  value={editEmployee.jobDescription.schedule.timeIn}
                  onChange={handleChange}
                  maxLength={5}
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Scheduled Time Out</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="timeOut"
                  placeholder="HH:MM"
                  value={editEmployee.jobDescription.schedule.timeOut}
                  onChange={handleChange}
                  maxLength={5}
                />
              </div>
            </div>
          </div>

          {message && (
            <p className={`feedback-message ${message.type}`}>{message.text}</p>
          )}

          <div className="modal-buttons">
            <button
              type="button"
              onClick={handleCancelClick}
              className="btn modal-button secondary"
            >
              Cancel
            </button>

            {canDelete && (
              <button
                type="button"
                onClick={handleDeleteClick}
                className="btn modal-button secondary"
              >
                Delete Employee
              </button>
            )}

            <button
              type="button"
              onClick={handleConfirmClick}
              className={`btn modal-button ${!hasChanges ? "disabled" : ""}`}
              disabled={!hasChanges}
            >
              Save Changes
            </button>
          </div>
        </form>
      </div>

      {isCancelModalOpen && (
        <CancelModal
          title="Cancel Changes"
          message="Are you sure you want to cancel editing this employee?"
          onClose={() => setIsCancelModalOpen(false)}
          onConfirm={handleCancel}
          cancelText="No"
          confirmText="Yes, Cancel"
        />
      )}

      {isDeleteModalOpen && (
        <DeleteModal
          title="Delete Employee"
          message={
            <div className="alert-icon">
              <IconAlertTriangle
                strokeWidth={2}
                width={75}
                height={75}
                color="Red"
              />
              <p>
                Are you sure you want to delete
                <b>
                  {" "}
                  {editEmployee.firstName} {editEmployee.lastName}
                </b>{" "}
                as an employee? This action cannot be undone.
              </p>
            </div>
          }
          onClose={() => setIsDeleteModalOpen(false)}
          onConfirm={handleDeleteEmployee}
          cancelText="No"
          confirmText="Yes, Delete"
        />
      )}

      {isConfirmModalOpen && (
        <ConfirmModal
          title="Confirm Changes"
          message={`Are you sure you want to edit ${editEmployee.firstName} ${editEmployee.lastName}?`}
          onClose={() => setIsConfirmModalOpen(false)}
          onConfirm={handleSubmit}
          cancelText="No"
          confirmText="Yes, Edit"
        />
      )}

      {isConfirmedModalOpen && (
        <ConfirmedMessageModal
          message={
            isDeleted
              ? "Employee deleted successfully"
              : "Employee details updated successfully"
          }
          onClose={() => {
            setIsConfirmedModalOpen(false);
            if (onUpdateEmployee) onUpdateEmployee();
            onClose();
          }}
        />
      )}
    </div>,
    document.body,
  );
};

export default EditEmployeeModal;

EditEmployeeModal.propTypes = {
  employee: PropTypes.shape().isRequired,
  onClose: PropTypes.func.isRequired,
  onUpdateEmployee: PropTypes.func.isRequired,
  canDelete: PropTypes.bool,
  payCard: PropTypes.object,
  onChangePay: PropTypes.func,
};
