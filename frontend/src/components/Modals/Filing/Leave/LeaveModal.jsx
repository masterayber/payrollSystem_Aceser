import { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import CancelModal from "../../Cancel/CancelModal";
import ConfirmModal from "../../Confirm/ConfirmModal";
import ConfirmedMessageModal from "../../Confirmed/ConfirmedMessageModal";
import "../../Modal.css";
import "../../../../styles/UserCSS/Approvals.css";
import Dropdown from "../../../Dropdown/Dropdown";
import API from "../../../../api";

import {
  CREDIT_LEAVE_TYPES,
  countWeekdays,
  daysText,
  monthName,
} from "../../../../utils/leaveCredits";
import { LEAVE_TYPE_NAMES } from "../../../../utils/leaveTypes";
import { refusalText } from "../../../../utils/feedback";
import {
  RELIEVER_TEXT,
  relieverBody,
  relieverChoices,
  relieverHint,
} from "../../../../utils/filingApprovals";

const LeaveModal = ({
  mode,
  request,
  credits,
  onClose,
  onUpdateLeaveRequests,
}) => {
  const isEdit = mode === "edit";
  // The reliever stored on the leave being edited ("" for none, and on a new leave)
  const storedRelieverId =
    isEdit && request?.relieverId ? String(request.relieverId) : "";
  const initialFormData =
    isEdit && request
      ? {
          leaveType: request.leaveType || "",
          leaveDetails: request.leaveDetails || "",
          startDate: request.startDate
            ? new Date(request.startDate).toISOString().slice(0, 10)
            : "",
          endDate: request.endDate
            ? new Date(request.endDate).toISOString().slice(0, 10)
            : "",
          relieverId: storedRelieverId,
        }
      : {
          leaveType: "",
          leaveDetails: "",
          startDate: "",
          endDate: "",
          relieverId: "",
        };

  const [formData, setFormData] = useState(initialFormData);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isConfirmedModalOpen, setIsConfirmedModalOpen] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isSingleDayLeave, setIsSingleDayLeave] = useState(
    isEdit ? formData.startDate === formData.endDate : false,
  );
  // The reliever picker: who may be picked (null while loading), whether the filer
  // holds an approval step (their reliever then approves in their place), and whether
  // the two reads failed
  const [relieverOptions, setRelieverOptions] = useState(null);
  const [isStepHolder, setIsStepHolder] = useState(false);
  const [relieverLoadFailed, setRelieverLoadFailed] = useState(false);
  // True once the filer picked (or cleared) the reliever, so the default never
  // overwrites their choice
  const relieverTouched = useRef(false);

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  // Who may be picked, and what the form knows of the filer. A new leave starts with
  // the default reliever; an edit keeps the leave's own.
  useEffect(() => {
    let isCurrent = true;
    const loadRelievers = async () => {
      try {
        const [options, form] = await Promise.all([
          API.get("/api/filing/reliever-options"),
          API.get("/api/filing/leave-form"),
        ]);
        if (!isCurrent) return;
        const list = Array.isArray(options.data) ? options.data : [];
        setRelieverOptions(list);
        setIsStepHolder(form.data?.stepHolder === true);
        const preset = form.data?.defaultRelieverId;
        if (
          !isEdit &&
          preset &&
          !relieverTouched.current &&
          list.some((option) => String(option.userId) === String(preset))
        ) {
          setFormData((prev) => ({ ...prev, relieverId: String(preset) }));
        }
      } catch (err) {
        console.error("Error fetching the reliever choices:", err);
        if (!isCurrent) return;
        setRelieverOptions([]);
        setRelieverLoadFailed(true);
      }
    };
    loadRelievers();
    return () => {
      isCurrent = false;
    };
  }, [isEdit]);

  // Any input change: the form now differs, and an earlier refusal no longer applies
  const markChanged = () => {
    setHasChanges(true);
    setErrorMessage("");
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    markChanged();
  };

  const handleLeaveTypeChange = (selectedType) => {
    setFormData((prev) => ({ ...prev, leaveType: selectedType }));
    markChanged();
  };

  const handleRelieverChange = (relieverId) => {
    relieverTouched.current = true;
    setFormData((prev) => ({ ...prev, relieverId }));
    markChanged();
  };

  const handleStartDateChange = (e) => {
    const { value } = e.target;
    setFormData((prev) => ({
      ...prev,
      startDate: value,
      endDate: isSingleDayLeave ? value : prev.endDate,
    }));
    markChanged();
  };

  const handleEndDateChange = (e) => {
    const { value } = e.target;
    setFormData((prev) => ({ ...prev, endDate: value }));
    markChanged();
  };

  const handleSingleDayToggle = (e) => {
    const checked = e.target.checked;
    setIsSingleDayLeave(checked);
    if (checked && formData.startDate) {
      setFormData((prev) => ({ ...prev, endDate: prev.startDate }));
    }
    markChanged();
  };

  const isFormValid = () => {
    const start = new Date(formData.startDate);
    const end = new Date(formData.endDate);
    return (
      formData.leaveType &&
      formData.leaveDetails.trim() &&
      formData.startDate &&
      formData.endDate &&
      end >= start
    );
  };

  const handleSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault();
    try {
      const token = localStorage.getItem("token");
      if (!token) {
        alert("No authentication token found. Please log in again.");
        return;
      }

      // API adds the Authorization header and sends the body as JSON. The reliever
      // goes with a new leave when one is picked, and with an edit only when it changed
      // ("" clears it); nothing of it is sent while its choices could not be loaded.
      const { relieverId, ...fields } = formData;
      const body = {
        ...fields,
        ...(relieverLoadFailed
          ? {}
          : relieverBody(relieverId, { isEdit, stored: storedRelieverId })),
      };
      if (isEdit) {
        await API.patch(`/api/filing/edit-leave/${request._id}`, body);
      } else {
        await API.post("/api/filing/apply-leave", body);
      }

      setIsConfirmModalOpen(false);
      setErrorMessage("");
      if (onUpdateLeaveRequests) onUpdateLeaveRequests();
      setTimeout(() => setIsConfirmedModalOpen(true), 300);
    } catch (err) {
      console.error(
        `Failed ${isEdit ? "updating" : "applying for"} leave:`,
        err,
      );
      setIsConfirmModalOpen(false);
      // Server refusal: its own text; a server fault or no reply: a plain message
      setErrorMessage(
        refusalText(err, `${isEdit ? "Update" : "Submission"} failed`),
      );
      // A refused edit (4xx, e.g. already decided): reload the list behind the
      // modal so the request loses its buttons; the modal stays open
      const status = err.response?.status;
      if (isEdit && status >= 400 && status < 500 && onUpdateLeaveRequests) {
        onUpdateLeaveRequests();
      }
    }
  };

  const handleCancelClick = (e) => {
    e.preventDefault();
    if (hasChanges) {
      setIsCancelModalOpen(true);
    } else {
      onClose();
    }
  };

  const handleConfirmClick = () => {
    if (!isFormValid()) {
      alert("Inputs cannot be empty");
      return;
    }
    setIsConfirmModalOpen(true);
  };

  const handleCancel = () => {
    setIsCancelModalOpen(false);
    onClose();
  };

  const closeConfirmed = () => {
    setIsConfirmedModalOpen(false);
    onClose();
  };

  const getCreditNote = () => {
    if (!credits || !CREDIT_LEAVE_TYPES.includes(formData.leaveType)) {
      return "";
    }
    const balance =
      formData.leaveType === "Vacation Leave"
        ? `Vacation Leave left: ${daysText(credits.vacation.available)}.`
        : `Sick Leave left in ${monthName(credits.sick.month)}: ${daysText(credits.sick.available)}.`;
    const requested =
      formData.startDate && formData.endDate >= formData.startDate
        ? ` This request: ${daysText(countWeekdays(formData.startDate, formData.endDate))} (Monday to Friday).`
        : "";
    return balance + requested;
  };

  const creditNote = getCreditNote();

  // The picker's choices and the one hint line under it (decision 13, decided ff)
  const relieverLoaded = relieverOptions !== null && !relieverLoadFailed;
  const choices = relieverLoaded
    ? relieverChoices(relieverOptions, isEdit ? request : null)
    : [];
  // More than "None": there is somebody to pick, or somebody stored
  const hasChoices = choices.length > 1;
  const hint = relieverLoaded
    ? relieverHint({
        stepHolder: isStepHolder,
        relieverId: formData.relieverId,
        hasOptions: relieverOptions.length > 0,
      })
    : "";

  return ReactDOM.createPortal(
    <div className="modal filing-modal filing-leave-modal ui-v2">
      <div className="modal-content filing-modal-content">
        <h3 className="filing-modal-title">
          {isEdit ? "Edit Leave Request" : "Apply for Leave"}
        </h3>
        <form
          onSubmit={handleSubmit}
          className="form-container filing-modal-form"
        >
          <div className="input-container">
            <div className="label-container">
              <span className="field-label">Leave Type</span>{" "}
              <span className="required">*</span>
            </div>
            <Dropdown
              options={LEAVE_TYPE_NAMES}
              value={formData.leaveType}
              onSelect={handleLeaveTypeChange}
              placeholder="Select Leave Type"
            />
          </div>

          <div className="input-container">
            <div className="label-container">
              <label htmlFor="filing-leave-details">Details of Leave</label>{" "}
              <span className="required">*</span>
            </div>
            <div className="input-group-signup">
              <input
                type="text"
                id="filing-leave-details"
                name="leaveDetails"
                value={formData.leaveDetails}
                onChange={handleInputChange}
                placeholder="Enter text here"
              />
            </div>
          </div>

          <div className="input-row filing-single-day-row">
            <label htmlFor="filing-single-day">Single Day Leave</label>
            <input
              type="checkbox"
              id="filing-single-day"
              className="modal-checkbox"
              checked={isSingleDayLeave}
              onChange={handleSingleDayToggle}
            />
          </div>

          <div className="input-row filing-date-row">
            <div className="input-container">
              <div className="label-container">
                <label htmlFor="filing-leave-start">Start Date</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="date"
                  id="filing-leave-start"
                  name="startDate"
                  value={formData.startDate}
                  onChange={handleStartDateChange}
                  required
                />
              </div>
            </div>

            <div className="input-container">
              <div className="label-container">
                <label htmlFor="filing-leave-end">End Date</label>{" "}
                <span className="required">*</span>
              </div>
              <div className="input-group-signup">
                <input
                  type="date"
                  id="filing-leave-end"
                  name="endDate"
                  value={formData.endDate}
                  onChange={handleEndDateChange}
                  required
                  disabled={isSingleDayLeave}
                  className={
                    isSingleDayLeave ? "filing-end-date-off" : undefined
                  }
                />
              </div>
            </div>
          </div>

          {/* The last field: its list opens upward (Approvals.css), clear of the buttons */}
          <div className="input-container reliever-picker">
            <div className="label-container">
              <span className="field-label">{RELIEVER_TEXT.label}</span>
            </div>
            {relieverOptions === null && (
              <p className="reliever-picker-note">{RELIEVER_TEXT.loading}</p>
            )}
            {relieverLoaded &&
              (hasChoices ? (
                <Dropdown
                  options={choices}
                  value={formData.relieverId}
                  onSelect={handleRelieverChange}
                  placeholder={RELIEVER_TEXT.none}
                />
              ) : (
                <p className="reliever-picker-note">
                  {RELIEVER_TEXT.noColleague}
                </p>
              ))}
            {relieverLoadFailed && (
              <p className="feedback-message error">
                {RELIEVER_TEXT.loadFailed}
              </p>
            )}
            {hint && <p className="reliever-hint">{hint}</p>}
          </div>

          {creditNote && <p className="feedback-message">{creditNote}</p>}
          {errorMessage && (
            <p className="feedback-message error">{errorMessage}</p>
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
              disabled={!hasChanges || !isFormValid()}
            >
              {isEdit ? "Save Changes" : "Apply"}
            </button>
          </div>
        </form>
      </div>

      {isCancelModalOpen && (
        <CancelModal
          title="Cancel Changes"
          message={`You have unsaved changes. Do you want to discard them?`}
          onClose={() => setIsCancelModalOpen(false)}
          onConfirm={handleCancel}
          cancelText="No"
          confirmText="Yes"
        />
      )}

      {isConfirmModalOpen && (
        <ConfirmModal
          title={isEdit ? "Update Leave Request" : "Confirm Application"}
          message={
            isEdit
              ? "Save changes to this leave request?"
              : `Are you sure you want to confirm application for ${formData.leaveType}?`
          }
          onClose={() => setIsConfirmModalOpen(false)}
          onConfirm={handleSubmit}
          confirmText={isEdit ? "Save" : "Yes"}
          cancelText={isEdit ? "Cancel" : "No"}
        />
      )}

      {isConfirmedModalOpen && (
        <ConfirmedMessageModal
          message={
            isEdit
              ? "Leave request successfully updated."
              : "Application submitted successfully."
          }
          onClose={closeConfirmed}
        />
      )}
    </div>,
    document.body,
  );
};

LeaveModal.propTypes = {
  mode: PropTypes.oneOf(["add", "edit"]).isRequired,
  request: PropTypes.object,
  credits: PropTypes.object,
  onClose: PropTypes.func.isRequired,
  onUpdateLeaveRequests: PropTypes.func,
};

export default LeaveModal;
