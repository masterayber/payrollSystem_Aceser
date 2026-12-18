import { startTransition, useContext, useEffect } from "react";
import PropTypes from "prop-types";
import { useLocation, useNavigate } from "react-router-dom";
import { IconArrowLeft, IconEye } from "@tabler/icons-react";
import Sidebar from "../components/Sidebar";
import Header from "../components/Header";
import { UserContext } from "../context/UserContext";
import {
  VIEW_AS_TEXT,
  isSeeingPage,
  seenContextValue,
  viewAsBarText,
} from "../utils/viewAs";

const MainLayout = ({ children }) => {
  const context = useContext(UserContext);
  const { userData, viewAs, endViewAs, viewAsNotice, clearViewAsNotice } =
    context;
  const location = useLocation();
  const navigate = useNavigate();

  // See as employee (SA4, utils/viewAs.js): one of the six pages, opened by the main
  // account from someone's profile
  const seeing = isSeeingPage(userData, viewAs, location.pathname);

  // Any other page (an admin page, the main account's own Approvals) ends it, so the
  // person never lingers behind the admin screens
  useEffect(() => {
    if (viewAs && !seeing) endViewAs();
  }, [viewAs, seeing, endViewAs]);

  // A reload could not reopen the seen person: the red box shows on the page the guard
  // sent the main account to (the Admin Dashboard), and goes once another page opens
  const showNotice = Boolean(
    viewAsNotice && location.pathname === viewAsNotice.path,
  );
  useEffect(() => {
    if (viewAsNotice && location.pathname !== viewAsNotice.path) {
      clearViewAsNotice();
    }
  }, [viewAsNotice, location.pathname, clearViewAsNotice]);

  // Back to the profile it was opened from. One transition with the page change (the
  // router changes pages in a transition), so the seen page never draws as the main
  // account's own for a moment.
  const backToAdmin = () => {
    const to = viewAs?.returnTo || "/employees";
    startTransition(() => {
      endViewAs();
      navigate(to);
    });
  };

  return (
    <div className="page-container">
      <Sidebar
        role={userData?.role}
        allowedPages={userData?.allowedPages}
        seenUser={seeing ? viewAs.user : null}
      />
      <Header role={userData?.role} seeing={seeing} />
      {seeing ? (
        <div className="view-as-page">
          <section
            className="view-as-bar ui-v2"
            aria-label={VIEW_AS_TEXT.barLabel}
          >
            <p className="view-as-text">
              <IconEye stroke={1.75} aria-hidden="true" />
              <span>{viewAsBarText(viewAs.user)}</span>
            </p>
            <button
              type="button"
              className="btn secondary small"
              onClick={backToAdmin}
            >
              <IconArrowLeft stroke={2} aria-hidden="true" />
              {VIEW_AS_TEXT.back}
            </button>
          </section>
          {/* The page reads the person as userData; nothing it writes is kept */}
          <UserContext.Provider value={seenContextValue(context, viewAs.user)}>
            {children}
          </UserContext.Provider>
        </div>
      ) : showNotice ? (
        <div className="view-as-page">
          <div className="view-as-bar view-as-ended ui-v2">
            <p className="feedback-message error" role="alert">
              {viewAsNotice.text}
            </p>
          </div>
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
};

export default MainLayout;

MainLayout.propTypes = {
  children: PropTypes.node.isRequired,
};
