import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import styles from './index.module.css';

export default function Home() {
  return (
    <Layout description="Entregas semanais e devlog do Monachopsis">
      <header className={styles.hero}>
        <div className="container">
          <h1 className={styles.title}>Monachopsis</h1>
          <p className={styles.subtitle}>
            Horror liminal em WebXR, sozinho ou em dupla: um explora no VR, o outro guia do PC.
            Os labirintos nascem de medições num computador quântico da IBM, e uma IA aprende a te encurralar.
            Você nunca está onde deveria estar.
          </p>
          <div className={styles.buttons}>
            <Link className="button button--primary button--lg" to="/semanas">
              Entregas semanais
            </Link>
            <Link className="button button--secondary button--lg" to="/devlog">
              Devlog
            </Link>
          </div>
        </div>
      </header>
    </Layout>
  );
}
