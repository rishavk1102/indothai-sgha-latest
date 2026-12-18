import { Navigate } from "react-router-dom";

/** The combined "Are you Client or Employee" page is replaced by the two login addresses. */
const Home = () => <Navigate to="/client/login" replace />;

export default Home;
