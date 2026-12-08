/* OpenBridge: multi-agent chat rooms and the local Agent Bridge. One
   surface, Teams, inside the shared shell (theme, side menu, settings). */
import ConfigContainer from "./CONTAINERs/config/container";
import ToastHost from "./BUILTIN_COMPONENTs/toast/toast_host";

const App = () => (
  <ConfigContainer>
    <ToastHost />
  </ConfigContainer>
);

export default App;
