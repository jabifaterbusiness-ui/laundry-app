import { Link } from "react-router-dom";
import "./PublicHomePage.css";

const features = [
  {
    icon: "▤",
    title: "Order management",
    description:
      "Keep customer orders organised, track progress, and know what needs attention at every stage.",
  },
  {
    icon: "♙",
    title: "Customer records",
    description:
      "Keep customer information and order history together for more consistent service.",
  },
  {
    icon: "₦",
    title: "Payments and invoicing",
    description:
      "Record payments, issue invoices, and follow outstanding customer balances.",
  },
  {
    icon: "▥",
    title: "Financial reporting",
    description:
      "Understand business activity with reports covering collections, expenses, and performance.",
  },
  {
    icon: "♧",
    title: "Staff and branches",
    description:
      "Coordinate your team and manage operations across supported business branches.",
  },
  {
    icon: "↗",
    title: "Business automation",
    description:
      "Bring everyday laundry operations into one connected business management platform.",
  },
];

export function PublicHomePage() {
  return (
    <main className="public-home">
      <header className="public-nav">
        <Link className="public-brand" to="/" aria-label="LaundryAngel home">
          <img src="/brand/laundryangel-logo.jpg" alt="" />
          <span>Laundry<span>Angel</span></span>
        </Link>
        <nav aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#about">About</a>
          <Link className="public-nav-login" to="/login">Sign in</Link>
          <Link className="public-nav-cta" to="/register-business">
            Get started
          </Link>
        </nav>
      </header>

      <section className="public-hero">
        <div className="public-hero-copy">
          <span className="public-eyebrow">LAUNDRY BUSINESS MANAGEMENT SOFTWARE</span>
          <h1>Run your laundry business with <span>clarity and control.</span></h1>
          <p>
            Manage customers, orders, payments, staff, branches, and financial
            reports in one connected platform built for modern laundry businesses.
          </p>
          <div className="public-hero-actions">
            <Link className="public-button public-button-primary" to="/register-business">
              Get started
              <span aria-hidden="true"> →</span>
            </Link>
            <Link className="public-button public-button-secondary" to="/login">
              Sign in to LaundryAngel
            </Link>
          </div>
          <p className="public-hero-note">
            One platform for your everyday laundry business operations.
          </p>
        </div>
        <div className="public-hero-visual" aria-label="LaundryAngel business management platform">
          <div className="public-visual-glow" />
          <div className="public-dashboard-preview">
            <div className="public-preview-top">
              <img src="/brand/laundryangel-logo.jpg" alt="" />
              <div>
                <strong>LaundryAngel</strong>
                <span>Business overview</span>
              </div>
              <span className="public-preview-status">Illustrative preview</span>
            </div>
            <div className="public-preview-heading">
              <span>Business operations</span>
              <strong>Your business, organised.</strong>
            </div>
            <div className="public-preview-grid">
              <div><span>Orders</span><strong>Manage</strong><small>Track every order</small></div>
              <div><span>Customers</span><strong>Organise</strong><small>Keep records together</small></div>
              <div><span>Payments</span><strong>Record</strong><small>Monitor collections</small></div>
              <div><span>Reports</span><strong>Understand</strong><small>Review performance</small></div>
            </div>
            <div className="public-preview-footer">
              <span>Orders</span><span>Customers</span><span>Finance</span><span>Reports</span>
            </div>
          </div>
          <div className="public-floating-note">
            <span>✦</span>
            <div><strong>More organised operations</strong><small>One connected workspace</small></div>
          </div>
        </div>
      </section>

      <section className="public-trust-strip" aria-label="Platform capabilities">
        <span>Customer records</span>
        <span>Order tracking</span>
        <span>Payments</span>
        <span>Staff operations</span>
        <span>Financial reports</span>
      </section>

      <section className="public-features" id="features">
        <div className="public-section-heading">
          <span className="public-eyebrow">BUILT FOR LAUNDRY OPERATIONS</span>
          <h2>Everything your business needs to stay organised.</h2>
          <p>
            Replace scattered records and disconnected processes with a
            structured way to manage your laundry business.
          </p>
        </div>
        <div className="public-feature-grid">
          {features.map((feature) => (
            <article className="public-feature-card" key={feature.title}>
              <span className="public-feature-icon" aria-hidden="true">{feature.icon}</span>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="public-solutions" aria-labelledby="public-solutions-title">
        <div className="public-section-heading">
          <span className="public-eyebrow">EXPLORE LAUNDRYANGEL</span>
          <h2 id="public-solutions-title">Tools for the way your laundry business works.</h2>
          <p>Explore how LaundryAngel supports business management, order organisation and laundry operations in Nigeria.</p>
        </div>
        <div className="public-solution-grid">
          <a className="public-solution-card" href="/laundry-management-software/">
            <h3>Laundry management software</h3>
            <p>Bring customers, orders, payments, staff and reporting together.</p>
            <span>Explore management software →</span>
          </a>
          <a className="public-solution-card" href="/laundry-order-management/">
            <h3>Laundry order management</h3>
            <p>Organise customer jobs, order progress, collections and payment records.</p>
            <span>Explore order management →</span>
          </a>
          <a className="public-solution-card" href="/laundry-business-software-nigeria/">
            <h3>Laundry business software in Nigeria</h3>
            <p>Explore connected workflows for running and reviewing your laundry operation.</p>
            <span>Explore the Nigeria solution →</span>
          </a>
        </div>
      </section>

      <section className="public-about" id="about">
        <div>
          <span className="public-eyebrow">ABOUT LAUNDRYANGEL</span>
          <h2>Modern technology for the laundry industry.</h2>
        </div>
        <div>
          <p>
            LaundryAngel helps laundry operators modernise daily business
            operations through accessible, reliable, and practical technology.
            From receiving an order to recording payment and reviewing business
            performance, the platform brings essential workflows together.
          </p>
          <p>
            Meet <a href="/founder/">Jabi Fater Peter, Founder &amp; Owner of LaundryAngel</a>,
            whose professional profile brings together accounting, internal auditing
            and business technology.
          </p>
        </div>
      </section>

      <section className="public-final-cta">
        <span className="public-eyebrow">YOUR BUSINESS. BETTER ORGANISED.</span>
        <h2>Bring your laundry operations together.</h2>
        <p>Start managing your business with LaundryAngel.</p>
        <Link className="public-button public-button-light" to="/register-business">
          Get started <span aria-hidden="true">→</span>
        </Link>
      </section>

      <footer className="public-footer">
        <Link className="public-brand" to="/">
          <img src="/brand/laundryangel-logo.jpg" alt="" />
          <span>Laundry<span>Angel</span></span>
        </Link>
        <span>© {new Date().getFullYear()} LaundryAngel. All rights reserved.</span>
        <a href="/founder/">Meet the founder</a>
        <Link to="/login">Sign in</Link>
      </footer>
    </main>
  );
}
