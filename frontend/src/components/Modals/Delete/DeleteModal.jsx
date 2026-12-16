import { useEffect, useRef } from "react";
import ReactDOM from "react-dom";
import PropTypes from "prop-types";
import "../Modal.css";
import useWindowFocus from "../useWindowFocus";

const DeleteModal = ({
  title,
  message,
  onClose,
  onConfirm,
  confirmText,
  cancelText,
}) => {
  const windowRef = useRef(null);
  useWindowFocus(windowRef);

  useEffect(() => {
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  return ReactDOM.createPortal(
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
    </div>,
    document.body,
  );
};

DeleteModal.propTypes = {
  title: PropTypes.string,
  message: PropTypes.string,
  onClose: PropTypes.func,
  onConfirm: PropTypes.func,
  confirmText: PropTypes.string,
  cancelText: PropTypes.string,
};

export default DeleteModal;
