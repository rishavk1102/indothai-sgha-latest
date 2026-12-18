import { useRef, useState } from "react";
import { Form } from "react-bootstrap";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { Button } from "primereact/button";
import { FloatLabel } from "primereact/floatlabel";
import { InputText } from "primereact/inputtext";
import { Password } from "primereact/password";
import "../../assets/css/login.css";
import CustomToast from "../../components/CustomToast";
import config from "../../config";
import { useAuth } from "../../context/AuthContext";
import { SHOW_DRAFT_RESUME_KEY } from "../../utils/clientWorkspace";

const COPY = {
  client: {
    portal: "Client portal",
    blurb:
      "Review the SGHAs IndoThai prepares for you, request changes and submit them back.",
    title: "Client login",
    sub: "Sign in with the email registered for your airline.",
    other: "IndoThai staff sign in on the admin login page.",
    otherTo: "/admin/login",
    forgot: "/Clientpassreset",
    loginType: "Client",
    after: "/dashboard/sgha_inbox",
  },
  admin: {
    portal: "Admin portal",
    blurb:
      "Create SGHAs for clients, review the changes they send back, and manage templates.",
    title: "Employee / Admin login",
    sub: "Sign in with your IndoThai employee account.",
    other: "Clients sign in on the client login page.",
    otherTo: "/client/login",
    forgot: "/passreset",
    loginType: "User",
    after: "/dashboard/Dashcommon",
  },
};

/** One login screen per role. `kind` is "client" or "admin". */
const PortalLogin = ({ kind }) => {
  const copy = COPY[kind];
  const toastRef = useRef(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const navigate = useNavigate();
  const { login } = useAuth();

  const showMessage = (severity, detail) => {
    const summary = severity.charAt(0).toUpperCase() + severity.slice(1);
    toastRef.current.show(severity, summary, detail);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const response = await axios.post(
        `${config.apiBASEURL}/AuthRoutes/user-login`,
        { email, password, loginType: copy.loginType },
        { withCredentials: true },
      );
      login(response.data);
      showMessage("success", `Welcome ${response.data.name}`);
      if (kind === "client") {
        try {
          sessionStorage.setItem(SHOW_DRAFT_RESUME_KEY, "1");
        } catch (err) {
          // ignore
        }
      }
      navigate(copy.after, {
        replace: true,
        state: kind === "client" ? { showDraftResume: true } : undefined,
      });
    } catch (error) {
      showMessage("error", "Invalid email or password");
    }
  };

  return (
    <>
      <div className={`portal-login ${kind}`}>
        <div className="lp-art">
          <img src={require("../../assets/images/logo.png")} alt="IndoThai" />
          <h2>{copy.portal}</h2>
          <p>{copy.blurb}</p>
        </div>
        <div className="lp-form">
          <div className="lp-card">
            <h3>{copy.title}</h3>
            <p className="lp-sub">{copy.sub}</p>
            <Form className="login-form" onSubmit={handleSubmit}>
              <FloatLabel>
                <InputText
                  id={`${kind}-email`}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <label htmlFor={`${kind}-email`}>Email</label>
              </FloatLabel>
              <FloatLabel>
                <Password
                  inputId={`${kind}-password`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  feedback={false}
                  toggleMask
                />
                <label htmlFor={`${kind}-password`}>Password</label>
              </FloatLabel>
              <div className="mb-3 d-flex justify-content-end">
                <Link to={copy.forgot}>Forgot password</Link>
              </div>
              <Button type="submit" label="Sign in" className="w-100 loginbtn" />
            </Form>
          </div>
          <p className="lp-other">
            <Link to={copy.otherTo}>{copy.other}</Link>
          </p>
        </div>
      </div>
      <CustomToast ref={toastRef} />
    </>
  );
};

export default PortalLogin;
