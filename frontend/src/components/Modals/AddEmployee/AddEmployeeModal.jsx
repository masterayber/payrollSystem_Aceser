import { useState, useEffect } from "react";
import ReactDOM from "react-dom";
import "../Modal.css";
// The eye button of the Password box (.profile-secret-toggle, as on Basic pay)
import "../../Profile/Profile.css";
import { IconEye, IconEyeClosed } from "@tabler/icons-react";
import Dropdown from "../../Dropdown/Dropdown";
import PropTypes from "prop-types";
import ConfirmModal from "../Confirm/ConfirmModal";
import CancelModal from "../Cancel/CancelModal";
import ConfirmedMessageModal from "../Confirmed/ConfirmedMessageModal";
import API from "../../../api";
import { manilaToday } from "../../../utils/cutoff";
import { checkPassword, PASSWORD_HINT } from "../../../utils/password";
import {
  addEmployeeDoneMessage,
  BASIC_PAY_HINT,
  checkBasicPay,
  missingAddEmployeeFields,
  missingFieldsMessage,
} from "../../../utils/employees";

const AddEmployeeModal = ({ onClose, onUpdateEmployee }) => {
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isConfirmedModalOpen, setIsConfirmedModalOpen] = useState(false);
  // The done window's text: whether the basic pay was sent for approval, and why not
  const [doneMessage, setDoneMessage] = useState("");
  const [addEmployee, setAddEmployee] = useState({
    firstName: "",
    lastName: "",
    employeeId: "",
    gender: "",
    email: "",
    username: "",
    password: "",
    designation: "",
    department: "",
    position: "",
    employmentType: "",
    startDate: "",
    regularizationDate: "",
    basicPay: "",
    timeIn: "",
    timeOut: "",
  });
  const [hasChanges, setHasChanges] = useState(false);
  // The Password box shows dots until the eye button is pressed
  const [isPasswordShown, setIsPasswordShown] = useState(false);
  // In-form { type, text } message (the checks before saving and server refusals)
  const [message, setMessage] = useState(null);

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

  useEffect(() => {
    API.get("/api/employee/latest-employeeId")
      .then((response) => {
        setAddEmployee((prev) => ({
          ...prev,
          employeeId: response.data.newEmployeeId || "",
        }));
      })
      .catch((err) => console.error("Failed to fetch Employee ID", err));
  }, []);

  const handleChange = (e) => {
    setAddEmployee({
      ...addEmployee,
      [e.target.name]: e.target.value,
    });
    setHasChanges(true);
  };

  const handleDropdownChange = (field, choice) => {
    // The position list's "Select Position" row means no position
    const value =
      field === "position" && choice === "Select Position" ? "" : choice;
    const next = { ...addEmployee, [field]: value };
    // A regular employee needs a date of regularization; start with today
    if (
      field === "employmentType" &&
      value === "Regular" &&
      !next.regularizationDate
    ) {
      next.regularizationDate = manilaToday();
    }
    setAddEmployee(next);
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

  const handleConfirmClick = async () => {
    // Every field marked with a red star, named in one line
    const missing = missingAddEmployeeFields(addEmployee);
    if (missing.length > 0) {
      setMessage({ type: "error", text: missingFieldsMessage(missing) });
      return;
    }

    const passwordProblem = checkPassword(addEmployee.password);
    if (passwordProblem) {
      setMessage({ type: "warning", text: passwordProblem });
      return;
    }

    // A blank basic pay is named in the missing-fields line above; 0, a negative,
    // text or more than 2 decimals is refused here, before the confirm window
    const basicPayProblem = checkBasicPay(addEmployee.basicPay);
    if (basicPayProblem) {
      setMessage({ type: "warning", text: basicPayProblem });
      return;
    }
    setMessage(null);

    try {
      const response = await API.post("/api/employee/check-user-exists", {
        email: addEmployee.email,
        username: addEmployee.username,
        employeeId: addEmployee.employeeId,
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

  // The form itself never saves: Enter in a field does nothing. Only Yes in the
  // confirm window (opened by ADD EMPLOYEE after its checks) calls handleSubmit.
  const handleFormSubmit = (e) => {
    e.preventDefault();
  };

  const handleSubmit = async () => {
    try {
      // Always with basicPay, which the server sends for approval as the first pay
      // (it saves none); an Admin who adds someone gets them on its pay list
      const response = await API.post(
        "/api/employee/add-employee-via-admin",
        addEmployee,
      );

      setDoneMessage(addEmployeeDoneMessage(response.data));
      setIsConfirmModalOpen(false);

      if (onUpdateEmployee) await onUpdateEmployee();

      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (error) {
      console.error("Failed adding employee:", error);
      setIsConfirmModalOpen(false);
      // Any refusal (no access to add employees, a bad value) stays in the form
      setMessage({
        type: "error",
        text: error.response?.data?.message || "Could not add the employee.",
      });
    }
  };

  return ReactDOM.createPortal(
    <div className="modal ui-v2">
      <div className="modal-content employee-modal-content">
        <h3>Add Employee</h3>
        <form onSubmit={handleFormSubmit} className="form-container">
          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>First Name</label> <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="text"
                  name="firstName"
                  placeholder="Enter First Name"
                  value={addEmployee.firstName}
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
                  placeholder="Enter Last Name"
                  value={addEmployee.lastName}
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
                  value={addEmployee.employeeId}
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
                placeholder="Select Gender"
                value={addEmployee.gender}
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
                  type="text"
                  name="email"
                  placeholder="Enter Email"
                  value={addEmployee.email}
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
                  placeholder="Enter Username"
                  value={addEmployee.username}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Password</label> <span className="required">*</span>
              </div>
              <div
                className="input-group-signup"
                style={{ display: "flex", alignItems: "center" }}
              >
                <input
                  type={isPasswordShown ? "text" : "password"}
                  name="password"
                  placeholder="Enter Password"
                  value={addEmployee.password}
                  onChange={handleChange}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="profile-secret-toggle"
                  style={{ marginRight: "10px" }}
                  aria-label={
                    isPasswordShown ? "Hide password" : "Show password"
                  }
                  title={isPasswordShown ? "Hide password" : "Show password"}
                  onClick={() => setIsPasswordShown(!isPasswordShown)}
                >
                  {/* The same eye as the sign-in page: open while the password shows */}
                  {isPasswordShown ? (
                    <IconEye stroke={2} size={20} />
                  ) : (
                    <IconEyeClosed stroke={2} size={20} />
                  )}
                </button>
              </div>
              <p className="password-rule">{PASSWORD_HINT}</p>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Designation</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={[...dropdownOptions.designations]}
                placeholder="Select Designation"
                value={addEmployee.designation}
                onSelect={(value) => handleDropdownChange("designation", value)}
              />
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Department</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={[...dropdownOptions.departments]}
                placeholder="Select Department"
                value={addEmployee.department}
                onSelect={(value) => handleDropdownChange("department", value)}
              />
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Position</label> <span className="required">*</span>
              </div>
              <Dropdown
                options={
                  addEmployee.department
                    ? [
                        "Select Position",
                        ...(dropdownOptions.positions[addEmployee.department] ||
                          []),
                      ]
                    : ["Select Position"]
                }
                placeholder="Select Position"
                value={addEmployee.position}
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
                placeholder="Select Employment Type"
                value={addEmployee.employmentType}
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
                  value={addEmployee.startDate}
                  onChange={handleChange}
                />
              </div>
            </div>
          </div>

          <div className="input-row">
            <div className="input-container">
              <div className="label-container">
                <label>Date of Regularization</label>
                {addEmployee.employmentType === "Regular" && (
                  <span className="required">*</span>
                )}
              </div>
              <div className="input-group-signup">
                <input
                  type="date"
                  name="regularizationDate"
                  value={addEmployee.regularizationDate}
                  onChange={handleChange}
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label>Basic Pay (monthly, PHP)</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="number"
                  name="basicPay"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={addEmployee.basicPay}
                  onChange={handleChange}
                  required
                />
              </div>
              <p className="password-rule">{BASIC_PAY_HINT}</p>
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
                  value={addEmployee.timeIn}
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
                  value={addEmployee.timeOut}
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
            <button
              type="button"
              onClick={handleConfirmClick}
              className={`btn modal-button ${!hasChanges ? "disabled" : ""}`}
              disabled={!hasChanges}
            >
              Add Employee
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
          title="Confirm Add"
          message={`Are you sure you want to add ${addEmployee.firstName} ${addEmployee.lastName} as an employee?`}
          onClose={() => setIsConfirmModalOpen(false)}
          onConfirm={handleSubmit}
          cancelText="No"
          confirmText="Yes"
        />
      )}

      {isConfirmedModalOpen && (
        <ConfirmedMessageModal
          message={doneMessage}
          onClose={() => {
            setIsConfirmedModalOpen(false);
            onClose();
          }}
        />
      )}
    </div>,
    document.body,
  );
};

export default AddEmployeeModal;

AddEmployeeModal.propTypes = {
  onClose: PropTypes.func,
  onUpdateEmployee: PropTypes.func,
};
