import React, { useEffect, useState } from 'react';
import Header from './Header';
import Sidebar_right from './Sidebar_right';
import '../assets/css/sidebar_header.css';
import { Container } from 'react-bootstrap';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';
import { getSghaDraftCount } from '../api/sghaDrafts';
import { buildClientMenu, CLIENT_ROUTES } from '../utils/clientWorkspace';
import { buildEmployeeMenu } from '../utils/employeeWorkspace';
const Layout = ({ children }) => {
  const { roleId, role } = useAuth();
  const [pages, setPages] = useState([]);
  const [pagesLoading, setPagesLoading] = useState(true);
  const [draftCount, setDraftCount] = useState(0);
  
  useEffect(() => {
    const fetchPages = async () => {
      if (!roleId) {
        setPages(role === 'Client' ? buildClientMenu([]) : buildEmployeeMenu([]));
        setPagesLoading(false);
        return;
      }
      
      try {
        setPagesLoading(true);
        const res = await api.get(`/roles/fetch_pages_by_role/${roleId}`);
        let fetchedPages = res.data.pages || [];

        if (role === 'Client') {
          fetchedPages = buildClientMenu(fetchedPages);
        } else {
          fetchedPages = buildEmployeeMenu(fetchedPages);
        }

        setPages(fetchedPages);
      } catch (err) {
        console.error("Sidebar fetch error:", err);
        
        // If authentication error, the user needs to log in again
        if (err.response?.status === 401) {
          console.warn("Authentication required - please log in again");
          // Don't clear pages immediately, let the auth context handle redirect
        }
        
        setPages(role === 'Client' ? buildClientMenu([]) : buildEmployeeMenu([]));
      } finally {
        setPagesLoading(false);
      }
    };

    fetchPages();
  }, [roleId, role]);

  useEffect(() => {
    if (role !== 'Client' || !roleId) {
      setDraftCount(0);
      return undefined;
    }
    let cancelled = false;
    const loadCount = async () => {
      try {
        const count = await getSghaDraftCount();
        if (!cancelled) setDraftCount(count);
      } catch (e) {
        if (!cancelled) setDraftCount(0);
      }
    };
    loadCount();
    const onFocus = () => loadCount();
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [role, roleId]);

  const pagesWithBadges =
    role === 'Client' && draftCount > 0
      ? pages.map((page) =>
          page.path === CLIENT_ROUTES.drafts
            ? { ...page, badge: draftCount }
            : page,
        )
      : pages;

  return (
    <div className="app-shell">
      <Header />
      <div className="app-shell-body">
        <Sidebar_right pages={pagesWithBadges}/>
        <main className="app-shell-main">
          <Container fluid className="position-relative p-0 h-100 d-flex flex-column">
            {children}
          </Container>
        </main>
      </div>
    </div>
  );
};

export default Layout;