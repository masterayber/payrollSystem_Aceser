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
            onChange={(e) => setOption(e.target.value)}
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
};

export default AddOptionModal;
