import { useEffect, useRef } from "react";
import ReactDOM from "react-dom";
import "../Modal.css";
import PropTypes from "prop-types";
import useWindowFocus from "../useWindowFocus";

// `title` is optional; every caller but Settings > Manage keeps the default "Success"
const ConfirmedMessageModal = ({ title = "Success", message, onClose }) => {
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
          <div className="modal-buttons">
            <button onClick={onClose} className="btn modal-button">
              OK
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ConfirmedMessageModal;

ConfirmedMessageModal.propTypes = {
  title: PropTypes.string,
  message: PropTypes.string.isRequired,
  onClose: PropTypes.func.isRequired,
};
