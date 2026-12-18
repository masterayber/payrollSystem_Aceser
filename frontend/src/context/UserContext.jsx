import { createContext, useState, useEffect, useCallback } from "react";
import propTypes from "prop-types";
import API from "../api";
import {
  endSession,
  isDatabaseDownError,
  sessionEndReason,
} from "../utils/session";
import {
  clearViewAs,
  readViewAs,
  saveViewAs,
  viewAsPath,
  viewAsRestoreNotice,
  viewAsToRestore,
} from "../utils/viewAs";

const INACTIVITY_LIMIT = 60 * 60 * 1000;
const ACTIVITY_EVENTS = [
  "click",
  "mousemove",
  "keydown",
  "scroll",
  "touchstart",
];

export const UserContext = createContext();

export const UserProvider = ({ children }) => {
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // The last sign-in load was answered "can't reach the database": PrivateRoute shows
  // that message instead of the page, and the sign-in is kept for a reload
  const [databaseDown, setDatabaseDown] = useState(false);
  // See as employee (SA4, utils/viewAs.js): { user, returnTo } while the main account
  // looks at an employee's own pages, else null. The person is kept in memory only; this
  // tab's sessionStorage keeps just their id and returnTo, so a reload on one of the six
  // pages reads them again. A sign-out, a new sign-in or Back to admin ends it.
  const [viewAs, setViewAs] = useState(null);
  // A reload while seeing: true until the kept person is read again or dropped, so the
  // page guard waits (PageLoading) instead of sending the page to the Admin Dashboard
  const [restoringViewAs, setRestoringViewAs] = useState(
    () => readViewAs() !== null,
  );
  // { text, path } when that re-read failed: MainLayout shows the text in a red box on
  // that page (the Admin Dashboard) and drops it once another page opens
  const [viewAsNotice, setViewAsNotice] = useState(null);

  const startViewAs = useCallback((user, returnTo) => {
    if (!user?._id) return;
    saveViewAs(String(user._id), returnTo);
    setViewAsNotice(null);
    setViewAs({ user, returnTo });
  }, []);

  const endViewAs = useCallback(() => {
    clearViewAs();
    setViewAs(null);
  }, []);

  const clearViewAsNotice = useCallback(() => setViewAsNotice(null), []);

  // reason: "" (silent), "inactive", "roleChanged" or "accountInactive"
  // (see utils/session.js)
  const clearSession = useCallback((reason = "") => {
    setUserData(null);
    setViewAs(null);
    endSession(reason);
  }, []);

  const refreshLastActivity = useCallback(() => {
    if (!localStorage.getItem("token") || !localStorage.getItem("userData")) {
      return;
    }
    localStorage.setItem("lastActivity", Date.now().toString());
  }, []);

  const setInitialUserData = useCallback((user) => {
    if (!user) return;
    setViewAs(null);
    clearViewAs();
    setUserData(user);
    localStorage.setItem("userData", JSON.stringify(user));
    localStorage.setItem("lastActivity", Date.now().toString());
  }, []);

  const refreshUserData = useCallback(async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      setLoading(false);
      return;
    }

    try {
      setIsRefreshing(true);
      const response = await API.get("/api/auth/me");
      const user = response.data.user;
      setDatabaseDown(false);

      // The whole user from the server, so mustChangePassword (sent by login and /me)
      // stays in userData
      if (user) {
        setUserData(user);
        localStorage.setItem("userData", JSON.stringify(user));
        localStorage.setItem("lastActivity", Date.now().toString());
      }
      return true;
    } catch (error) {
      console.error("Error refreshing user data:", error);
      // The database is down: keep the token, so a reload works once it is back
      if (isDatabaseDownError(error)) {
        setDatabaseDown(true);
        return false;
      }
      // The API interceptor normally handles ROLE_CHANGED and ACCOUNT_INACTIVE first
      // (and this catch is not reached); this keeps their messages if it ever gets here.
      clearSession(sessionEndReason(error));
      return false;
    } finally {
      setIsRefreshing(false);
      setLoading(false);
    }
  }, [clearSession]);

  const refreshDataSection = useCallback(
    async (sections = ["attendance", "leaveRequests", "overtimeRequests"]) => {
      const token = localStorage.getItem("token");
      if (!token || !userData?._id) return;

      try {
        setIsRefreshing(true);
        const response = await API.get("/api/auth/me");
        const freshData = response.data.user;

        setUserData((prev) => {
          if (!prev) return prev;
          const updated = { ...prev };

          sections.forEach((section) => {
            if (freshData[section] !== undefined) {
              updated[section] = freshData[section];
            }
          });

          localStorage.setItem("userData", JSON.stringify(updated));
          return updated;
        });

        return true;
      } catch (error) {
        console.error("Error refreshing data section:", error);
        return false;
      } finally {
        setIsRefreshing(false);
      }
    },
    [userData?._id],
  );

  const updateUserDataLocally = useCallback((updates) => {
    setUserData((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...updates };
      localStorage.setItem("userData", JSON.stringify(updated));
      return updated;
    });
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("token");
    const lastActivity = Number(localStorage.getItem("lastActivity"));

    if (!token) {
      localStorage.removeItem("userData");
      localStorage.removeItem("lastActivity");
      setUserData(null);
      setLoading(false);
      return;
    }

    const storedUser = localStorage.getItem("userData");
    if (storedUser) {
      try {
        setUserData(JSON.parse(storedUser));
      } catch (error) {
        console.error("Invalid cached user data:", error);
        localStorage.removeItem("userData");
      }
    }

    if (!lastActivity || Date.now() - lastActivity > INACTIVITY_LIMIT) {
      clearSession("inactive");
      return;
    }

    refreshUserData();
  }, [clearSession, refreshUserData]);

  // After a reload, once the signed-in account is loaded: read the kept person again
  // (only the main account, only on one of the six pages), else drop the key. A refusal
  // or a failed read ends seeing-as; the guard then sends the page to the Admin
  // Dashboard, which shows why. While the database is down the key stays for the next
  // reload.
  useEffect(() => {
    if (!restoringViewAs || loading) return undefined;
    if (databaseDown) {
      setRestoringViewAs(false);
      return undefined;
    }

    const kept = viewAsToRestore(
      userData,
      readViewAs(),
      window.location.pathname,
    );
    if (!kept) {
      clearViewAs();
      setRestoringViewAs(false);
      return undefined;
    }

    let current = true;
    API.get(viewAsPath(kept.userId))
      .then(({ data }) => {
        if (!current) return;
        if (!data?.user?._id) throw new Error("No user in the view-as reply");
        setViewAs({ user: data.user, returnTo: kept.returnTo });
      })
      .catch((error) => {
        if (!current) return;
        console.error("Failed to reopen See as employee:", error);
        clearViewAs();
        setViewAsNotice(viewAsRestoreNotice(userData, error));
      })
      .finally(() => {
        if (current) setRestoringViewAs(false);
      });

    return () => {
      current = false;
    };
  }, [restoringViewAs, loading, databaseDown, userData]);

  useEffect(() => {
    const handleActivity = () => {
      if (!userData) return;
      refreshLastActivity();
    };

    ACTIVITY_EVENTS.forEach((eventName) => {
      document.addEventListener(eventName, handleActivity);
    });

    return () => {
      ACTIVITY_EVENTS.forEach((eventName) => {
        document.removeEventListener(eventName, handleActivity);
      });
    };
  }, [refreshLastActivity, userData]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      const lastActivity = Number(localStorage.getItem("lastActivity"));
      const token = localStorage.getItem("token");

      if (!token) {
        return;
      }

      if (!lastActivity || Date.now() - lastActivity > INACTIVITY_LIMIT) {
        clearSession("inactive");
      }
    }, 60 * 1000);

    return () => clearInterval(intervalId);
  }, [clearSession]);

  const updateUserProfilePhoto = (newProfilePhoto) => {
    setUserData((prev) => {
      if (!prev) return null;
      const updatedUser = { ...prev, profilePhoto: newProfilePhoto };
      localStorage.setItem("userData", JSON.stringify(updatedUser));
      return updatedUser;
    });
  };

  return (
    <UserContext.Provider
      value={{
        userData,
        setUserData,
        setInitialUserData,
        refreshUserData,
        refreshDataSection,
        updateUserDataLocally,
        clearSession,
        loading,
        isRefreshing,
        databaseDown,
        updateUserProfilePhoto,
        viewAs,
        startViewAs,
        endViewAs,
        restoringViewAs,
        viewAsNotice,
        clearViewAsNotice,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

UserProvider.propTypes = {
  children: propTypes.node.isRequired,
};
