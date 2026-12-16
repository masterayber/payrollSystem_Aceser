import { useRef } from "react";
import "../Modal.css";
import PropTypes from "prop-types";
import useWindowFocus from "../useWindowFocus";

const CancelModal = ({
  title,
  message,
  onClose,
  onConfirm,
  cancelText,
  confirmText,
}) => {
  const windowRef = useRef(null);
  useWindowFocus(windowRef);

  return (
    <div ref={windowRef} className="modal ui-v2">
      <div className="modal-content">
        <h3>{title}</h3>
        <div className="message">
          <p>{message}</p>
        </div>

        <div className="modal-buttons">
          <button onClick={onClose} className="btn modal-button secondary">
            {cancelText}
          </button>
          <button onClick={onConfirm} className="btn modal-button">
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};

CancelModal.propTypes = {
  title: PropTypes.string,
  message: PropTypes.string,
  onClose: PropTypes.func,
  onConfirm: PropTypes.func,
  cancelText: PropTypes.string,
  confirmText: PropTypes.string,
};

export default CancelModal;
