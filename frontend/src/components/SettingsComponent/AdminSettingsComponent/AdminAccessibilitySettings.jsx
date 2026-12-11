import "../SettingsComponent.css";

// Nothing can be set here yet: the tab keeps its heading and says so. (Its two
// switches, Theme and Push Notifications, changed and saved nothing.)
const AdminAccessibilitySettings = () => {
  return (
    <div className="settings-content">
      <div className="setting-tab">
        <div className="setting-tab-title">
          <p>Accessibility</p>
        </div>

        <p className="setting-section-text-description">
          Nothing to set here yet.
        </p>
      </div>
    </div>
  );
};

export default AdminAccessibilitySettings;
