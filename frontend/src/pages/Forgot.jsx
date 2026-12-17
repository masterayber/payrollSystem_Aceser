import { useState } from "react";
import axios from "axios";
import { IconArrowLeft } from "@tabler/icons-react";
import { useNavigate } from "react-router-dom";
import "../styles/Forgot.css";
import { feedbackFromError } from "../utils/feedback";

const ForgotPassword = () => {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleForgot = async (e) => {
    e.preventDefault();
    setLoading(true); // Start loading
    setMessage(null); // Reset the message

    // Basic email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setMessage({
        type: "warning",
        text: "Please enter a valid email address",
      });

      setLoading(false);
      return;
    }

    try {
      const response = await axios.post(
        "http://localhost:5000/api/auth/forgot-password",
        { email },
      );
      setMessage({ type: "success", text: response.data.message });

      navigate("/otp", {
        state: { email, expiresAt: response.data.expiresAt },
      });
    } catch (error) {
      setMessage(feedbackFromError(error, "Something went wrong"));
    } finally {
      setLoading(false); // Stop loading
    }
  };

  return (
    <div className="auth-page forgotPassword-container ui-v2 auth-v2">
      <form className="forgotPassword-form" onSubmit={handleForgot}>
        <button
          type="button"
          className="btn back-button icon-only"
          aria-label="Back to login"
          onClick={() => navigate("/")}
        >
          <IconArrowLeft stroke={2} />
        </button>

        {/* The server answers the same for a registered and an unregistered
            email, so the wording promises no lookup result */}
        <h2 className="forgot-title">Reset your password</h2>
        <p className="forgot-sub">
          Enter your email. If it is registered, we will send a 6-digit code to
          it.
        </p>
        <div className="input-container">
          <div className="input-group-forgot">
            <input
              type="email"
              name="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
        </div>
        {message && (
          <p className={`feedback-message ${message.type}`}>{message.text}</p>
        )}

        <button type="submit" className="btn send-button" disabled={loading}>
          {loading ? "Sending..." : "Send"}
        </button>
      </form>
    </div>
  );
};

export default ForgotPassword;
