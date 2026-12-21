import { useState, useEffect, useContext, useRef } from "react";
import { UserContext } from "../../context/UserContext";
import { EmployeeContext } from "../../context/EmployeeContext";
import "../../styles/AdminCSS/AdminDashboard.css";
import "../../components/TimeDate/TimeDate";
import TimeDate from "../../components/TimeDate/TimeDate";
import Calendar from "../../components/CalendarComponent/CalendarComponent";
import AttendanceChart from "../../components/AttendanceChart/AttendanceChart";
import { IconDotsVertical } from "@tabler/icons-react";
import { format } from "date-fns";
import { Link, useNavigate } from "react-router-dom";
import API from "../../api";
import { activeOnly } from "../../utils/employees";
import {
  isPayNotSet,
  PAY_NOT_SET_PATH,
  payNotSetCountText,
} from "../../utils/payVisibility";
import { canLoad, hasPage } from "../../utils/pageAccess";

const AdminDashboard = () => {
  const { userData } = useContext(UserContext);
  const { employeeData } = useContext(EmployeeContext);
  const navigate = useNavigate();

  const [openDropdown, setOpenDropdown] = useState(null);
  const showDailyDropdown = openDropdown === "daily";
  const showCalendarDropdown = openDropdown === "calendar";
  const showPayrollDropdown = openDropdown === "payroll";
  const showPendingDropdown = openDropdown === "pending";
  const [timedInCount, setTimedInCount] = useState(0);
  const [timedOutCount, setTimedOutCount] = useState(0);
  const [onTimeCount, setOnTimeCount] = useState(0);
  const [lateCount, setLateCount] = useState(0);
  const [absentCount, setAbsentCount] = useState(0);
  const [todayAttendance, setTodayAttendance] = useState([]);
  const [pendingUsers, setPendingUsers] = useState([]);

  const dailyDropdownRef = useRef(null);
  const dailySvgRef = useRef(null);
  const calendarDropdownRef = useRef(null);
  const calendarSvgRef = useRef(null);
  const payrollDropdownRef = useRef(null);
  const payrollSvgRef = useRef(null);
  const pendingDropdownRef = useRef(null);
  const pendingSvgRef = useRef(null);

  const toggleDropdown = (name) => (event) => {
    event.stopPropagation();
    setOpenDropdown((prev) => (prev === name ? null : name));
  };
  const toggleDailyDropdown = toggleDropdown("daily");
  const toggleCalendarDropdown = toggleDropdown("calendar");
  const togglePayrollDropdown = toggleDropdown("payroll");
  const togglePendingDropdown = toggleDropdown("pending");

  useEffect(() => {
    const fetchTodayAttendance = async () => {
      try {
        const today = new Date();
        const formattedToday = today.toISOString().split("T")[0].trim();

        const employees = activeOnly(employeeData);

        // Fetch today's attendance
        const attRes = await API.get("/api/attendance/attendance", {
          params: { date: formattedToday },
        });
        const attendance = attRes.data;

        setTodayAttendance(attendance);

        if (attendance && attendance.length > 0) {
          const timedIn = attendance.filter((entry) => entry.timeIn).length;
          const timedOut = attendance.filter((entry) => entry.timeOut).length;

          setTimedInCount(timedIn);
          setTimedOutCount(timedOut);
        }

        let onTime = 0;
        let late = 0;

        const scheduledTimeIn = new Date(`${formattedToday}T08:00:00`);

        attendance.forEach((record) => {
          if (record.timeIn) {
            const [hours, minutes] = record.timeIn.split(":").map(Number);
            const timeIn = new Date(formattedToday);
            timeIn.setHours(hours, minutes, 0, 0);

            if (timeIn <= scheduledTimeIn) {
              onTime++;
            } else {
              late++;
            }
          }
        });

        const absent = employees.length - attendance.length;

        setOnTimeCount(onTime);
        setLateCount(late);
        setAbsentCount(absent);
      } catch (error) {
        console.error("Error fetching today's attendance:", error);
      }
    };

    if (employeeData.length > 0) {
      fetchTodayAttendance();
    }
  }, [employeeData]);

  // Pending sign-ups need the "employees" tick (the server guards the list with it)
  const showPending = canLoad(userData, "pendingUsers");

  useEffect(() => {
    if (!showPending) {
      setPendingUsers([]);
      return;
    }

    const fetchPendingUsers = async () => {
      try {
        const response = await API.get("/api/auth/pending-users");
        setPendingUsers(response.data);
      } catch (error) {
        console.error("Error fetching pending users:", error);
      }
    };

    fetchPendingUsers();
  }, [showPending]);

  // Close the open dropdown when clicking outside it (or its toggle icon)
  useEffect(() => {
    if (!openDropdown) return;

    const refs = {
      daily: [dailyDropdownRef, dailySvgRef],
      calendar: [calendarDropdownRef, calendarSvgRef],
      payroll: [payrollDropdownRef, payrollSvgRef],
      pending: [pendingDropdownRef, pendingSvgRef],
    };

    const handleClickOutside = (event) => {
      const [dropdownRef, svgRef] = refs[openDropdown];
      if (
        !dropdownRef.current?.contains(event.target) &&
        !svgRef.current?.contains(event.target)
      ) {
        setOpenDropdown(null);
      }
    };

    document.addEventListener("click", handleClickOutside);
    return () => {
      document.removeEventListener("click", handleClickOutside);
    };
  }, [openDropdown]);

  // Active employees whose basic pay is not set. The server marks only people
  // whose pay this caller can see, so the count is already scoped.
  const payNotSetCount = activeOnly(employeeData).filter((employee) =>
    isPayNotSet(employee.jobDescription),
  ).length;

  const todayAttendanceData = {
    onTime: onTimeCount,
    late: lateCount,
    absent: absentCount,
    leave: 0,
  };

  return (
    <div className="main-content admin-dashboard ui-v2">
      <div className="data-card greetings-card dashboard-greeting-card">
        <div className="message-container">
          <div className="greetings-message">
            <span>Good Day, </span>
            <span className="user-highlight">
              {/* An Admin account has no employee record; its name is on the account */}
              {userData?.employee?.firstName ||
                userData?.firstName ||
                userData?.username}
            </span>
            <span>!</span>
          </div>
          <p>{timedInCount} Employees have timed in today.</p>
        </div>

        <TimeDate />
      </div>

      {payNotSetCount > 0 && (
        <p className="feedback-message warning dashboard-pay-notice">
          <span>{payNotSetCountText(payNotSetCount)}</span>
          {hasPage(userData, "employees") && (
            <Link to={PAY_NOT_SET_PATH}>Show them</Link>
          )}
        </p>
      )}

      <div className="data-card-container dashboard-summary-grid">
        <div className="data-card dashboard-stat-card">
          <div className="message-container">
            <div className="data-title">Total employees</div>
            <div className="data-value">{activeOnly(employeeData).length}</div>
          </div>
        </div>

        <div className="data-card dashboard-stat-card">
          <div className="message-container">
            <div className="data-title">Total employees timed in</div>
            <div className="data-value">{timedInCount}</div>
          </div>
        </div>

        <div className="data-card dashboard-stat-card">
          <div className="message-container">
            <div className="data-title">Total employees timed out</div>
            <div className="data-value">{timedOutCount}</div>
          </div>
        </div>
      </div>

      <div className="data-card-container dashboard-attendance-grid">
        <div className="data-card dashboard-panel dashboard-transactions-panel">
          <div className="user-track-title">
            <p>Recent Attendance</p>
            <div className="dots-button-container">
              <button
                type="button"
                aria-label="Recent attendance options"
                aria-expanded={showDailyDropdown}
                onClick={toggleDailyDropdown}
                ref={dailySvgRef}
                className="dots-button dashboard-menu-button btn icon-only"
              >
                <IconDotsVertical stroke={2} />
              </button>
              {showDailyDropdown && (
                <div className="dropdown-details" ref={dailyDropdownRef}>
                  <button
                    className="dropdown-item-details"
                    onClick={() => navigate("/admin-attendance")}
                  >
                    View Details
                  </button>
                </div>
              )}
            </div>
          </div>
          <div className="table dashboard-table dashboard-transaction-table">
            <div className="table-header">
              <article className="table-header-container">
                <p>Name</p>
              </article>
              <article className="table-header-container">
                <p>Time</p>
              </article>
              <article className="table-header-container">
                <p>Type</p>
              </article>
            </div>

            {todayAttendance.length > 0 ? (
              todayAttendance
                .flatMap((record) => {
                  const emp = employeeData.find(
                    (e) =>
                      e._id === record.userId ||
                      e.employeeId === record.employeeId,
                  );
                  const name = emp
                    ? `${emp.firstName} ${emp.lastName}`
                    : "Unknown Employee";
                  const logs = [];
                  if (record.timeIn)
                    logs.push({
                      name,
                      time: record.timeIn,
                      type: "IN",
                      timestamp: record.timeIn,
                    });
                  if (record.timeOut)
                    logs.push({
                      name,
                      time: record.timeOut,
                      type: "OUT",
                      timestamp: record.timeOut,
                    });
                  return logs;
                })
                // Sort by time descending (most recent first)
                .sort((a, b) => b.time.localeCompare(a.time))
                .map((log, idx) => (
                  <div className="table-content" key={idx}>
                    <article className="table-content-container">
                      <p>{log.name}</p>
                    </article>
                    <article className="table-content-container">
                      <p>{log.time}</p>
                    </article>
                    <article className="table-content-container">
                      <p>{log.type}</p>
                    </article>
                  </div>
                ))
            ) : (
              <p className="no-data">No attendance found this day.</p>
            )}
          </div>
        </div>

        <div className="data-card dashboard-panel dashboard-attendance-panel">
          <div className="user-track-title">
            <p>Today&apos;s Attendance</p>
          </div>
          <AttendanceChart attendanceData={todayAttendanceData} />
        </div>
      </div>

      <div className="data-card dashboard-panel dashboard-calendar-panel">
        <div className="user-track-title">
          <p>Calendar</p>
          <div className="dots-button-container">
            <button
              type="button"
              aria-label="Calendar options"
              aria-expanded={showCalendarDropdown}
              onClick={toggleCalendarDropdown}
              ref={calendarSvgRef}
              className="dots-button dashboard-menu-button btn icon-only"
            >
              <IconDotsVertical stroke={2} />
            </button>
            {showCalendarDropdown && (
              <div className="dropdown-details" ref={calendarDropdownRef}>
                <button
                  className="dropdown-item-details"
                  onClick={() => navigate("/admin-calendar")}
                >
                  View Details
                </button>
              </div>
            )}
          </div>
        </div>
        <Calendar isAdmin />
      </div>

      <div className="data-card dashboard-panel dashboard-payroll-panel">
        <div className="user-track-title">
          <p>Payroll Summary</p>
          <div className="dots-button-container">
            <button
              type="button"
              aria-label="Payroll summary options"
              aria-expanded={showPayrollDropdown}
              onClick={togglePayrollDropdown}
              ref={payrollSvgRef}
              className="dots-button dashboard-menu-button btn icon-only"
            >
              <IconDotsVertical stroke={2} />
            </button>
            {showPayrollDropdown && (
              <div className="dropdown-details" ref={payrollDropdownRef}>
                <button
                  className="dropdown-item-details"
                  onClick={() => navigate("admin-payroll")}
                >
                  View Details
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="table dashboard-table dashboard-payroll-table">
          <div className="table-header">
            <article className="table-header-container">
              <p>Pay Period</p>
            </article>
            <article className="table-header-container numeric">
              <p>Gross Pay</p>
            </article>
            <article className="table-header-container numeric">
              <p>Deduction</p>
            </article>
            <article className="table-header-container numeric">
              <p>Net Pay</p>
            </article>
          </div>
          <div className="table-content">
            <article className="table-content-container">
              <p>02/11/25 - 02/25/25</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
          </div>
          <div className="table-content">
            <article className="table-content-container">
              <p>01/26/25 - 02/10/25</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
          </div>
          <div className="table-content">
            <article className="table-content-container">
              <p>01/11/25 - 01/25/25</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
            <article className="table-content-container numeric">
              <p>0000000.00</p>
            </article>
          </div>
        </div>
      </div>

      {showPending && (
        <div className="data-card dashboard-panel dashboard-pending-panel">
          <div className="user-track-title">
            <p>Pending Users</p>
            <div className="dots-button-container">
              <button
                type="button"
                aria-label="Pending users options"
                aria-expanded={showPendingDropdown}
                onClick={togglePendingDropdown}
                ref={pendingSvgRef}
                className="dots-button dashboard-menu-button btn icon-only"
              >
                <IconDotsVertical stroke={2} />
              </button>
              {showPendingDropdown && (
                <div className="dropdown-details" ref={pendingDropdownRef}>
                  <button
                    className="dropdown-item-details"
                    onClick={() => navigate("/employees")}
                  >
                    View Details
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="table dashboard-table dashboard-pending-table">
            <div className="table-header">
              <article className="table-header-container">
                <p>First Name</p>
              </article>
              <article className="table-header-container">
                <p>Last Name</p>
              </article>
              <article className="table-header-container">
                <p>Email</p>
              </article>
              <article className="table-header-container">
                <p>Date Created</p>
              </article>
            </div>

            {pendingUsers.length > 0 ? (
              pendingUsers.map((user) => (
                <div className="table-content" key={user._id}>
                  <article className="table-content-container">
                    <p>{user.firstName}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{user.lastName}</p>
                  </article>
                  <article className="table-content-container">
                    <p>{user.email}</p>
                  </article>
                  <article className="table-content-container">
                    <p>
                      {user.createdAt
                        ? format(
                            new Date(user.createdAt),
                            "EEE, MMM dd, yyyy hh:mm a",
                          )
                        : "N/A"}
                    </p>
                  </article>
                </div>
              ))
            ) : (
              <p className="no-data">No pending users found.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
