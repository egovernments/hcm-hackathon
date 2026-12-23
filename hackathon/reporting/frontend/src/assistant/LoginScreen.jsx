import PropTypes from "prop-types";
import { useState } from "react";
import { Button, Card, HeaderComponent, TextInput } from "../ui";
import logoWhite from "./brand/digit-footer-bw.png";

/** Demo stand-in for the HCM employee login, laid out like it. */
const LoginScreen = ({ onLogin }) => {
  const [username, setUsername] = useState("demo.supervisor");

  const submit = (event) => {
    event.preventDefault();
    onLogin(username);
  };

  return (
    <main className="ra-login">
      <Card className="ra-login-card">
        <HeaderComponent className="ra-heading">Report Assistant</HeaderComponent>
        <form className="ra-stack" onSubmit={submit}>
          <label htmlFor="username">User name</label>
          <TextInput id="username" name="username" value={username} onChange={(event) => setUsername(event.target.value)} />
          <p className="ra-note">Prototype: demo sign-in with no password. Please do not enter real credentials.</p>
          <Button variation="primary" label="Continue" type="submit" />
        </form>
      </Card>
      <img className="ra-footer-logo" src={logoWhite} alt="Powered by DIGIT" />
    </main>
  );
};

LoginScreen.propTypes = { onLogin: PropTypes.func.isRequired };

export default LoginScreen;
