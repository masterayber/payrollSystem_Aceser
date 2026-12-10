import { useCallback, useContext, useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import { IconEdit, IconLock, IconPlus, IconTrash } from "@tabler/icons-react";
import API from "../../../api";
import AddModal from "../../Modals/DropdownOption/AddOption/AddOption";
import EditModal from "../../Modals/DropdownOption/EditOption/EditOption";
import ConfirmModal from "../../Modals/Confirm/ConfirmModal";
import ConfirmedMessageModal from "../../Modals/Confirmed/ConfirmedMessageModal";
import Dropdown from "../../Dropdown/Dropdown";
import { UserContext } from "../../../context/UserContext";
import { refusalText } from "../../../utils/feedback";
import { LOCK_TITLE, isLocked } from "../../../utils/manageLocks";
import {
  HEAD_TEXT,
  candidateLabel,
  headBody,
  headConfirm,
  headName,
  headRowFor,
  headView,
  headsUrl,
  pickOptions,
  readHeads,
} from "../../../utils/departmentHeads";
import "./AdminManageSettings.css";

const DROPDOWN_TYPES = [
  {
    key: "designations",
    label: "Designations",
    singular: "Designation",
    api: "designations",
  },
  {
    key: "employmentTypes",
    label: "Employment Types",
    singular: "Employment Type",
    api: "employmentTypes",
  },
  // Drawn across the page, under the other two: its rows also show the head
  {
    key: "departments",
    label: "Departments",
    singular: "Department",
    api: "departments",
  },
  // Add dropdowns here when needed
];

// The console gets only faults: no reply at all, or the server failed (5xx). A refusal
// (4xx) is expected and shows on screen.
const logFault = (label, error) => {
  const status = error?.response?.status;
  if (!status || status >= 500) console.error(label, error);
};

const ACTION_FAILED = "An error occurred while processing request.";

const singularOf = (type) =>
  type === "positions"
    ? "Position"
    : DROPDOWN_TYPES.find((d) => d.key === type)?.singular || "";

// The rows of one card; Edit and Delete are icon buttons labelled for screen readers.
// `renderHead` adds the Head column (Departments only). A row `isRowLocked` says the
// server always refuses shows a lock instead of the two icons.
const OptionList = ({
  options,
  emptyText,
  onEdit,
  onDelete,
  renderHead,
  isRowLocked,
}) => {
  if (options.length === 0) {
    return <p className="manage-empty">{emptyText}</p>;
  }

  return (
    <ul className={`manage-list ${renderHead ? "manage-heads" : ""}`}>
      {renderHead && (
        <li className="manage-row manage-heads-titles" aria-hidden="true">
          <span>Department</span>
          <span>Head</span>
        </li>
      )}
      {options.map((option) => (
        <li className="manage-row" key={option}>
          <span className="manage-row-name" title={option}>
            {option}
          </span>
          {renderHead?.(option)}
          {isRowLocked?.(option) ? (
            <div className="manage-row-actions manage-row-locked">
              <span
                className="manage-lock"
                role="img"
                title={LOCK_TITLE}
                aria-label={`${option}: ${LOCK_TITLE}`}
              >
                <IconLock size={18} stroke={2} aria-hidden="true" />
              </span>
            </div>
          ) : (
            <div className="manage-row-actions">
              <button
                type="button"
                className="manage-icon-button"
                title="Edit"
                aria-label={`Edit ${option}`}
                onClick={() => onEdit(option)}
              >
                <IconEdit size={18} stroke={2} />
              </button>
              <button
                type="button"
                className="manage-icon-button danger"
                title="Delete"
                aria-label={`Delete ${option}`}
                onClick={() => onDelete(option)}
              >
                <IconTrash size={18} stroke={2} />
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
};

OptionList.propTypes = {
  options: PropTypes.arrayOf(PropTypes.string).isRequired,
  emptyText: PropTypes.string.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  renderHead: PropTypes.func,
  isRowLocked: PropTypes.func,
};

// One department's head. `row` is null while the heads load or when they can't be shown.
const HeadCell = ({ department, row, loading, userData, onPick, onRemove }) => {
  const view = row && headView(row, userData);

  if (!view) {
    return (
      <div className="manage-head" tabIndex={-1}>
        <span className="manage-head-detail">
          {loading ? HEAD_TEXT.loading : HEAD_TEXT.notAvailable}
        </span>
      </div>
    );
  }

  return (
    <div
      className="manage-head"
      role="group"
      aria-label={`Head of ${department}`}
      tabIndex={-1}
    >
      <div className="manage-head-text">
        {view.name && <span className="manage-head-name">{view.name}</span>}
        {view.noHead && (
          <span className="manage-no-head">{HEAD_TEXT.noHead}</span>
        )}
        {view.detail && (
          <span className="manage-head-detail">{view.detail}</span>
        )}
        {view.note && <span className="manage-head-detail">{view.note}</span>}
      </div>

      {(view.pickText || view.canRemove) && (
        <div className="manage-head-actions">
          {view.pickText && (
            <button
              type="button"
              className="manage-head-button"
              aria-label={`${view.pickText} for ${department}`}
              onClick={(event) => onPick(event, row)}
            >
              {view.pickText}
            </button>
          )}
          {view.canRemove && (
            <button
              type="button"
              className="manage-head-button danger"
              aria-label={`Remove head for ${department}`}
              onClick={(event) => onRemove(event, row)}
            >
              Remove
            </button>
          )}
        </div>
      )}
    </div>
  );
};

HeadCell.propTypes = {
  department: PropTypes.string.isRequired,
  row: PropTypes.object,
  loading: PropTypes.bool.isRequired,
  userData: PropTypes.object,
  onPick: PropTypes.func.isRequired,
  onRemove: PropTypes.func.isRequired,
};

// Picks the new head from the row's candidates; the page confirms before saving
const PickHeadModal = ({ row, options, onClose, onPick }) => {
  const [userId, setUserId] = useState("");
  // Undefined too when the list was loaded again and no longer has them
  const picked = options.find((person) => person.userId === userId);

  // The page behind doesn't scroll, as with the other boxes
  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  return ReactDOM.createPortal(
    <div className="modal">
      <div className="modal-content manage-head-modal">
        <h3>{row.head ? "Change Head" : "Set Head"}</h3>
        <div className="message">
          <p>Pick the head of the {row.department} department:</p>
        </div>
        {row.head && (
          <p className="manage-head-current">
            Current head: {headName(row.head)}
          </p>
        )}
        <label className="manage-head-field">
          New head
          <select
            value={picked ? userId : ""}
            onChange={(event) => setUserId(event.target.value)}
          >
            <option value="">Select an employee</option>
            {options.map((person) => (
              <option key={person.userId} value={person.userId}>
                {candidateLabel(person)}
              </option>
            ))}
          </select>
        </label>
        <div className="modal-buttons">
          <button type="button" className="btn modal-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn modal-button"
            onClick={() => onPick(picked)}
            disabled={!picked}
          >
            Continue
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

PickHeadModal.propTypes = {
  row: PropTypes.object.isRequired,
  options: PropTypes.arrayOf(PropTypes.object).isRequired,
  onClose: PropTypes.func.isRequired,
  onPick: PropTypes.func.isRequired,
};

const FOCUSABLE = "button:not(:disabled), select";

// Makes a box about heads (the shared ones too) work with the keyboard and screen
// readers: it is read out as `label`, takes the focus and keeps it, Escape closes it,
// and the focus goes back to where it was, without scrolling the page. If that button is
// gone (Remove, once the head is removed), `onFocusLost` moves the focus instead.
const HeadBox = ({ label, onClose, onFocusLost, children }) => {
  const boxRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    // Boxes are drawn at the end of the page's body, the newest last
    const box = [
      ...document.querySelectorAll("body > .modal > .modal-content"),
    ].pop();
    boxRef.current = box;
    box?.setAttribute("role", "dialog");
    box?.setAttribute("aria-modal", "true");
    box?.querySelector(FOCUSABLE)?.focus();

    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      else onFocusLost();
    };
  }, [onFocusLost]);

  useEffect(() => {
    boxRef.current?.setAttribute("aria-label", label);
  }, [label]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !boxRef.current) return;

      // Tab goes round inside the box, and back into it after a click outside
      const items = [...boxRef.current.querySelectorAll(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      const { activeElement } = document;
      if (
        activeElement === (event.shiftKey ? first : last) ||
        !boxRef.current.contains(activeElement)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  return children;
};

HeadBox.propTypes = {
  label: PropTypes.string.isRequired,
  onClose: PropTypes.func.isRequired,
  onFocusLost: PropTypes.func.isRequired,
  children: PropTypes.node.isRequired,
};

const AdminManageSettings = () => {
  const { userData } = useContext(UserContext);
  const [dropdownOptions, setDropdownOptions] = useState({
    designations: [],
    departments: [],
    employmentTypes: [],
    positions: {},
  });
  // The values the server always refuses to rename or remove: { departments, positions },
  // or null when the reply had none (then every row shows its icons)
  const [locked, setLocked] = useState(null);

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isConfirmedMessageModalOpen, setIsConfirmedMessageModalOpen] =
    useState(false);

  const [currentDropdownType, setCurrentDropdownType] = useState("");
  const [optionToAdd, setOptionToAdd] = useState("");
  const [selectedOption, setSelectedOption] = useState("");
  const [confirmAction, setConfirmAction] = useState(""); // ADD | EDIT | DELETE

  // Positions Management
  const [selectedDepartment, setSelectedDepartment] = useState("");

  // A list change is being saved: another click on Confirm does nothing
  const [isSaving, setIsSaving] = useState(false);
  // A refused add or edit: the red line inside the Add or Edit box
  const [boxError, setBoxError] = useState("");
  // A refused delete: the red box above the lists
  const [listError, setListError] = useState("");

  // Department heads: the server's rows, or null while they load or can't be shown
  const [heads, setHeads] = useState(null);
  const [headsError, setHeadsError] = useState("");
  // A refused head change
  const [headError, setHeadError] = useState("");
  const [headSuccess, setHeadSuccess] = useState("");
  // The department whose picker is open
  const [pickDepartment, setPickDepartment] = useState("");
  // The change in the confirm box: { department, head, person }
  const [headChange, setHeadChange] = useState(null);
  const [isSavingHead, setIsSavingHead] = useState(false);

  // Only the latest request's reply is used, so a slow one never brings old data back
  const dropdownsRequest = useRef(0);
  const headsRequest = useRef(0);
  // The Head cell used last, for the focus
  const headCell = useRef(null);

  // The red boxes above the departments; a new number scrolls them into view. An effect,
  // not a ref on the box: a box that closes at the same time unlocks the page and gives
  // the focus back in its clean-up, and clean-ups run first.
  const headAlerts = useRef(null);
  const [alertsScroll, setAlertsScroll] = useState(0);
  const scrollToAlerts = () => setAlertsScroll((count) => count + 1);

  useEffect(() => {
    if (alertsScroll > 0) {
      headAlerts.current?.scrollIntoView({ block: "nearest" });
    }
  }, [alertsScroll]);

  // The same for the red box above the lists
  const listAlert = useRef(null);
  const [listErrorScroll, setListErrorScroll] = useState(0);

  useEffect(() => {
    if (listErrorScroll > 0) {
      listAlert.current?.scrollIntoView({ block: "nearest" });
    }
  }, [listErrorScroll]);

  const showListError = (text) => {
    setListError(text);
    setListErrorScroll((count) => count + 1);
  };

  // `scroll`: bring a failure into view. Not when Manage opens, so the page doesn't jump.
  const loadHeads = useCallback(async ({ scroll = true } = {}) => {
    const request = ++headsRequest.current;
    setHeadsError("");
    try {
      const { data } = await API.get(headsUrl());
      if (request !== headsRequest.current) return;
      const rows = readHeads(data);
      setHeads(rows);
      if (!rows) {
        setPickDepartment("");
        setHeadsError(HEAD_TEXT.loadFailed);
        if (scroll) scrollToAlerts();
      }
    } catch (error) {
      if (request !== headsRequest.current) return;
      logFault("Error loading department heads:", error);
      // Heads that may be old are not left on screen, nor a picker that lists them
      setHeads(null);
      setPickDepartment("");
      setHeadsError(refusalText(error, HEAD_TEXT.loadFailed));
      if (scroll) scrollToAlerts();
    }
  }, []);

  // Takes the heads off the screen; a reply still on its way is ignored
  const clearHeads = () => {
    headsRequest.current += 1;
    setHeads(null);
    setPickDepartment("");
    setHeadsError("");
    setHeadError("");
  };

  const retryHeads = () => {
    setHeadError("");
    loadHeads();
  };

  useEffect(() => {
    fetchDropdowns();
    loadHeads({ scroll: false });
  }, [loadHeads]);

  const fetchDropdowns = async () => {
    const request = ++dropdownsRequest.current;
    try {
      const { data } = await API.get("/api/dropdownOption");
      if (request !== dropdownsRequest.current) return;

      // Ensure all expected properties exists with default empty arrays
      const safeData = {
        designations: data?.designations || [],
        departments: data?.departments || [],
        employmentTypes: data?.employmentTypes || [],
        positions: data?.positions || {},
      };

      setDropdownOptions(safeData);
      setLocked(data?.locked || null);
      // Clear the picked department once it's renamed or deleted
      setSelectedDepartment((prev) =>
        safeData.departments.includes(prev) ? prev : "",
      );
    } catch (error) {
      if (request !== dropdownsRequest.current) return;
      logFault("Error fetching dropdowns:", error);
      // Set Default empty state on error
      setDropdownOptions({
        designations: [],
        departments: [],
        employmentTypes: [],
        positions: {},
      });
    }
  };

  // A new action starts without the last refusal's words
  const clearRefusals = () => {
    setBoxError("");
    setListError("");
  };

  const handleAddClick = (type) => {
    clearRefusals();
    setCurrentDropdownType(type);
    setIsAddModalOpen(true);
  };

  const handleEditClick = (type, option) => {
    clearRefusals();
    setCurrentDropdownType(type);
    setSelectedOption(option);
    setIsEditModalOpen(true);
  };

  const handleDeleteClick = (type, option) => {
    clearRefusals();
    setCurrentDropdownType(type);
    setSelectedOption(option);
    setConfirmAction("delete");
    setIsConfirmModalOpen(true);
  };

  const handleConfirmAdd = (newOption) => {
    setBoxError("");
    setOptionToAdd(newOption);
    setConfirmAction("add");
    setIsConfirmModalOpen(true);
  };

  const handleConfirmEdit = (newOption) => {
    setBoxError("");
    setOptionToAdd(newOption);
    setConfirmAction("edit");
    setIsConfirmModalOpen(true);
  };

  const handleConfirmedAction = async () => {
    if (isSaving) return;
    const isDepartments = currentDropdownType === "departments";

    // An add or edit refusal goes back into its box, which keeps the typed text; a
    // delete refusal goes to the red box above the lists
    const showRefusal = (text) => {
      setIsConfirmModalOpen(false);
      if (confirmAction === "delete") showListError(text);
      else setBoxError(text);
    };

    setIsSaving(true);
    try {
      if (confirmAction === "add" && !optionToAdd?.trim()) {
        showRefusal("Please enter a valid option.");
        return;
      }

      const isPositions = currentDropdownType === "positions";

      if (isPositions && !selectedDepartment) {
        showRefusal("Please select a department");
        return;
      }

      const dropdownMeta = !isPositions
        ? DROPDOWN_TYPES.find((d) => d.key === currentDropdownType)
        : null;
      if (!isPositions && !dropdownMeta) return;

      const baseUrl = "/api/dropdownOption";
      const url = isPositions
        ? `${baseUrl}/positions/${encodeURIComponent(selectedDepartment)}/${confirmAction}`
        : `${baseUrl}/${dropdownMeta.api}/${confirmAction}`;

      const bodyMap = {
        add: isPositions
          ? { option: optionToAdd.trim(), department: selectedDepartment }
          : { option: optionToAdd.trim() },
        edit: isPositions
          ? {
              oldOption: selectedOption,
              newOption: optionToAdd.trim(),
              department: selectedDepartment,
            }
          : { oldOption: selectedOption, newOption: optionToAdd.trim() },
        delete: { option: selectedOption },
      };

      const methodMap = {
        add: "POST",
        edit: "PUT",
        delete: "DELETE",
      };

      const method = methodMap[confirmAction];
      const body = bodyMap[confirmAction];

      if (!method || !body) {
        showRefusal("Invalid Action.");
        return;
      }

      await API.request({ url, method, data: body });

      // The heads on screen belong to the old list, so they are loaded again
      if (isDepartments) clearHeads();
      await fetchDropdowns();
      if (isDepartments) loadHeads();

      setIsConfirmModalOpen(false);
      setIsAddModalOpen(false);
      setIsEditModalOpen(false);
      clearRefusals();

      setTimeout(() => setIsConfirmedMessageModalOpen(true), 300);
    } catch (error) {
      logFault(`Error during ${confirmAction}:`, error);
      // The change may still have been saved (its reply was lost)
      if (isDepartments) loadHeads();
      showRefusal(refusalText(error, ACTION_FAILED));
    } finally {
      setIsSaving(false);
    }
  };

  // Clears the last messages and keeps the cell for the focus
  const startHeadChange = (event) => {
    headCell.current = event.currentTarget.closest(".manage-head");
    setHeadError("");
    setHeadSuccess("");
  };

  const handlePickHeadClick = (event, row) => {
    startHeadChange(event);
    setPickDepartment(row.department);
  };

  const handleRemoveHeadClick = (event, row) => {
    startHeadChange(event);
    setHeadChange({ department: row.department, head: row.head, person: null });
  };

  const handleHeadPicked = (row, person) => {
    setPickDepartment("");
    setHeadChange({ department: row.department, head: row.head, person });
  };

  // The confirm box can't be closed while the change is being saved
  const closeHeadConfirm = () => {
    if (!isSavingHead) setHeadChange(null);
  };

  const handleHeadConfirmed = async () => {
    if (!headChange || isSavingHead) return;

    // A list asked for before this save is out of date
    const request = ++headsRequest.current;
    setIsSavingHead(true);
    try {
      const { data } = await API.put(
        headsUrl(headChange.department),
        headBody(headChange),
      );
      const rows = readHeads(data);
      if (rows && request === headsRequest.current) {
        setHeads(rows);
        setHeadsError("");
      } else {
        clearHeads();
        loadHeads();
      }
      setHeadSuccess(data?.message || HEAD_TEXT.saved);
    } catch (error) {
      logFault("Error saving department head:", error);
      // The screen may be out of date; 404: the department or the employee is gone. The
      // lists come first, so the page doesn't move after the scroll to the red box.
      if (error.response?.status === 404) await fetchDropdowns();
      setHeadError(refusalText(error, HEAD_TEXT.saveFailed));
      scrollToAlerts();
      loadHeads();
    } finally {
      setIsSavingHead(false);
      setHeadChange(null);
    }
  };

  const focusHeadCell = useCallback(() => {
    const cell = headCell.current;
    (cell?.querySelector("button") ?? cell)?.focus({ preventScroll: true });
  }, []);

  const pickRow = pickDepartment ? headRowFor(heads, pickDepartment) : null;
  const headConfirmText = headChange && headConfirm(headChange);

  const hasDepartments = dropdownOptions.departments.length > 0;
  const positionOptions = selectedDepartment
    ? dropdownOptions.positions[selectedDepartment] || []
    : [];
  const positionsEmptyText = !hasDepartments
    ? "Add a department first."
    : selectedDepartment
      ? `No positions in ${selectedDepartment} yet.`
      : "Pick a department to see its positions.";

  return (
    <div className="settings-content manage-settings">
      <div className="setting-tab">
        <div className="setting-tab-title">
          <p>Manage Employment Configuration</p>
        </div>

        {listError && (
          <p
            className="feedback-message error manage-list-error"
            role="alert"
            ref={listAlert}
          >
            {listError}
          </p>
        )}

        <div className="manage-grid">
          {DROPDOWN_TYPES.map((dropdown) => {
            const options = dropdownOptions[dropdown.key] || [];
            const isDepartments = dropdown.key === "departments";

            return (
              <section
                className={`manage-card ${isDepartments ? "manage-card-wide" : ""}`}
                key={dropdown.key}
              >
                <div className="manage-card-header">
                  <div className="manage-card-title">
                    <h3>{dropdown.label}</h3>
                    <span className="manage-count">{options.length}</span>
                  </div>
                  <button
                    type="button"
                    className="manage-add-button"
                    onClick={() => handleAddClick(dropdown.key)}
                  >
                    <IconPlus size={16} stroke={2.5} />
                    Add
                  </button>
                </div>

                {isDepartments && (headsError || headError) && (
                  <div className="manage-heads-alerts" ref={headAlerts}>
                    {headsError && (
                      <div
                        className="feedback-message error manage-heads-error"
                        role="alert"
                      >
                        <span>{headsError}</span>
                        <button
                          type="button"
                          className="manage-head-button"
                          onClick={retryHeads}
                        >
                          Retry
                        </button>
                      </div>
                    )}

                    {/* Both can say the server was not reached: shown once */}
                    {headError && headError !== headsError && (
                      <p className="feedback-message error" role="alert">
                        {headError}
                      </p>
                    )}
                  </div>
                )}

                <OptionList
                  options={options}
                  emptyText={`No ${dropdown.label.toLowerCase()} yet.`}
                  onEdit={(option) => handleEditClick(dropdown.key, option)}
                  onDelete={(option) => handleDeleteClick(dropdown.key, option)}
                  isRowLocked={
                    isDepartments
                      ? (option) => isLocked(locked, "departments", option)
                      : undefined
                  }
                  renderHead={
                    isDepartments
                      ? (department) => (
                          <HeadCell
                            department={department}
                            row={headRowFor(heads, department)}
                            loading={heads === null && !headsError}
                            userData={userData}
                            onPick={handlePickHeadClick}
                            onRemove={handleRemoveHeadClick}
                          />
                        )
                      : undefined
                  }
                />
              </section>
            );
          })}

          <section className="manage-card manage-card-wide">
            <div className="manage-card-header">
              <div className="manage-card-title">
                <h3>Positions</h3>
                {selectedDepartment && (
                  <span className="manage-count">{positionOptions.length}</span>
                )}
              </div>
              <button
                type="button"
                className="manage-add-button"
                onClick={() => handleAddClick("positions")}
                disabled={!selectedDepartment}
                title={selectedDepartment ? undefined : "Pick a department first"}
              >
                <IconPlus size={16} stroke={2.5} />
                Add
              </button>
            </div>
            <div className="manage-department-picker">
              <p>Department</p>
              <Dropdown
                options={dropdownOptions.departments}
                placeholder="Select a department"
                value={selectedDepartment}
                onSelect={setSelectedDepartment}
              />
            </div>
            <OptionList
              options={positionOptions}
              emptyText={positionsEmptyText}
              onEdit={(option) => handleEditClick("positions", option)}
              onDelete={(option) => handleDeleteClick("positions", option)}
              isRowLocked={(option) => isLocked(locked, "positions", option)}
            />
          </section>
        </div>
      </div>

      {isAddModalOpen && (
        <AddModal
          title={`Add ${singularOf(currentDropdownType)}`}
          message={
            currentDropdownType === "positions"
              ? `Add a new position for ${selectedDepartment}:`
              : `Add a new ${singularOf(currentDropdownType)} option:`
          }
          onClose={() => {
            setIsAddModalOpen(false);
            setBoxError("");
          }}
          onAddOption={handleConfirmAdd}
          error={boxError}
          onType={() => setBoxError("")}
          disabled={currentDropdownType === "positions" && !selectedDepartment}
        />
      )}

      {isEditModalOpen && (
        <EditModal
          title={`Edit ${singularOf(currentDropdownType)}`}
          message={
            currentDropdownType === "positions"
              ? `Edit the position in ${selectedDepartment}:`
              : `Edit the ${singularOf(currentDropdownType)} option:`
          }
          onClose={() => {
            setIsEditModalOpen(false);
            setBoxError("");
          }}
          onEditOption={handleConfirmEdit}
          error={boxError}
          onType={() => setBoxError("")}
          confirmText="Edit"
          cancelText="Cancel"
          currentOption={selectedOption}
        />
      )}

      {isConfirmModalOpen && (
        <ConfirmModal
          title={`Confirm ${
            confirmAction.charAt(0).toUpperCase() + confirmAction.slice(1)
          }`}
          message={
            currentDropdownType === "positions"
              ? confirmAction === "add"
                ? `Are you sure you want to add ${optionToAdd} to the ${selectedDepartment} department?`
                : confirmAction === "edit"
                  ? `Are you sure you want to change ${selectedOption} to ${optionToAdd} in the ${selectedDepartment} department?`
                  : `Are you sure you want to delete ${selectedOption} from the ${selectedDepartment} department?`
              : confirmAction === "add"
                ? `Are you sure you want to add "${optionToAdd}" as a new ${singularOf(currentDropdownType)}?`
                : confirmAction === "edit"
                  ? `Are you sure you want to change "${selectedOption}" to "${optionToAdd}"?`
                  : `Are you sure you want to delete "${selectedOption}"?`
          }
          onClose={() => setIsConfirmModalOpen(false)}
          onConfirm={handleConfirmedAction}
        />
      )}

      {isConfirmedMessageModalOpen && (
        <ConfirmedMessageModal
          title={`Option ${
            confirmAction === "edit"
              ? "Edited Successfully"
              : confirmAction === "delete"
                ? "Deleted Successfully"
                : "Added Successfully"
          }`}
          message={
            currentDropdownType === "positions"
              ? confirmAction === "edit"
                ? `"${selectedOption}" has been changed to "${optionToAdd}" in the "${selectedDepartment}" department successfully!`
                : confirmAction === "delete"
                  ? `"${selectedOption}" has been deleted from the "${selectedDepartment}" department successfully!`
                  : `"${optionToAdd}" has been added to the "${selectedDepartment}" department successfully!`
              : confirmAction === "edit"
                ? `"${selectedOption}" has been changed to "${optionToAdd}" successfully!`
                : confirmAction === "delete"
                  ? `"${selectedOption}" has been deleted successfully!`
                  : `"${optionToAdd}" has been added successfully!`
          }
          onClose={() => setIsConfirmedMessageModalOpen(false)}
        />
      )}

      {pickRow && (
        <HeadBox
          label={`Pick the head of the ${pickRow.department} department`}
          onClose={() => setPickDepartment("")}
          onFocusLost={focusHeadCell}
        >
          <PickHeadModal
            row={pickRow}
            options={pickOptions(pickRow, userData)}
            onClose={() => setPickDepartment("")}
            onPick={(person) => handleHeadPicked(pickRow, person)}
          />
        </HeadBox>
      )}

      {headChange && (
        <HeadBox
          label={`${headConfirmText.title}. ${headConfirmText.message}`}
          onClose={closeHeadConfirm}
          onFocusLost={focusHeadCell}
        >
          <ConfirmModal
            title={headConfirmText.title}
            message={headConfirmText.message}
            onClose={closeHeadConfirm}
            onConfirm={handleHeadConfirmed}
            confirmText={isSavingHead ? "Saving..." : "Confirm"}
          />
        </HeadBox>
      )}

      {/* After the confirm box closes, so the focus goes back first */}
      {headSuccess && !headChange && (
        <HeadBox
          label={`Success. ${headSuccess}`}
          onClose={() => setHeadSuccess("")}
          onFocusLost={focusHeadCell}
        >
          <ConfirmedMessageModal
            message={headSuccess}
            onClose={() => setHeadSuccess("")}
          />
        </HeadBox>
      )}
    </div>
  );
};

export default AdminManageSettings;
