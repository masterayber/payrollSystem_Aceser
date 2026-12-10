import { useState, useEffect } from "react";
import ReactDOM from "react-dom";
import "../../Modal.css";
import PropTypes from "prop-types";
import { EMPTY_INPUT_TEXT } from "../AddOption/AddOption";

// Like the Add box: the typed text stays until the page closes the box after the save
// works, and `error` is the page's red line for a refused save.
const EditOptionModal = ({
  title,
  message,
  onClose,
  onEditOption,
  confirmText,
  cancelText,
  currentOption,
  error = "",
  onType,
}) => {
  const [option, setOption] = useState(currentOption || "");
  const [inputError, setInputError] = useState("");

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    setOption(currentOption || "");
  }, [currentOption]);

  const handleEditClick = () => {
    if (option.trim() === "") {
      setInputError(EMPTY_INPUT_TEXT);
      return;
    }
    setInputError("");
    onEditOption(option);
  };

  // Typing clears the red line: the box's own "Input cannot be empty", and through
  // `onType` the page's refusal (the page clears its `error`)
  const handleType = (e) => {
    setOption(e.target.value);
    setInputError("");
    if (onType) onType();
  };

  const redLine = inputError || error;

  return ReactDOM.createPortal(
    <div className="modal">
      <div className="modal-content">
        <h3>{title}</h3>
        <div className="message">
          <p>{message}</p>
        </div>
        <div className="input-group-signup">
          <input
            type="text"
            name="option"
            placeholder="Edit Option"
            value={option}
            aria-invalid={redLine ? "true" : undefined}
            onChange={handleType}
          />
        </div>
        {redLine && (
          <p className="feedback-message error" role="alert">
            {redLine}
          </p>
        )}
        <div className="modal-buttons">
          <button onClick={onClose} className="btn modal-button">
            {cancelText}
          </button>
          <button onClick={handleEditClick} className="btn modal-button">
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

EditOptionModal.propTypes = {
  title: PropTypes.string,
  message: PropTypes.string,
  onClose: PropTypes.func,
  onEditOption: PropTypes.func,
  confirmText: PropTypes.string,
  cancelText: PropTypes.string,
  currentOption: PropTypes.string,
  error: PropTypes.string,
  // Called on every keystroke, so the page can clear the refusal it passed in `error`
  onType: PropTypes.func,
};

export default EditOptionModal;
