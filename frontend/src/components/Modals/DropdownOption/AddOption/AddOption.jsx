import { useState, useEffect } from "react";
import ReactDOM from "react-dom";
import "../../Modal.css";
import PropTypes from "prop-types";

export const EMPTY_INPUT_TEXT = "Input cannot be empty";

// The box keeps the typed text until the page closes it, which it does once the save
// works. `error` is the page's red line for a refused save (the server's words); an empty
// box shows its own red line instead of a pop-up.
const AddOptionModal = ({
  title,
  message,
  onClose,
  onAddOption,
  confirmText = "Add",
  error = "",
  onType,
}) => {
  const [option, setOption] = useState("");
  const [inputError, setInputError] = useState("");

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  const handleAddClick = () => {
    if (option.trim() === "") {
      setInputError(EMPTY_INPUT_TEXT);
      return;
    }
    setInputError("");
    onAddOption(option);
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
            placeholder="Add Option"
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
            Cancel
          </button>
          <button onClick={handleAddClick} className="btn modal-button">
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

AddOptionModal.propTypes = {
  title: PropTypes.string,
  message: PropTypes.string,
  onClose: PropTypes.func,
  onAddOption: PropTypes.func.isRequired,
  confirmText: PropTypes.string,
  error: PropTypes.string,
  // Called on every keystroke, so the page can clear the refusal it passed in `error`
  onType: PropTypes.func,
};

export default AddOptionModal;
