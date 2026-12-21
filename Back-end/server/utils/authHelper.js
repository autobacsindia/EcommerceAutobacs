import fetch from 'node-fetch';

const API_BASE_URL = process.env.API_BASE_URL || 'http://localhost:5000';

/**
 * Authenticate as admin user and get JWT token
 * @returns {Promise<string>} JWT token
 */
export async function getAdminAuthToken() {
  // Credentials come from the environment only. This helper used to carry a
  // hard-coded admin email and password (removed 2026-12-21).
  const email = process.env.SCRIPT_ADMIN_EMAIL;
  const password = process.env.SCRIPT_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('Set SCRIPT_ADMIN_EMAIL and SCRIPT_ADMIN_PASSWORD to run this script.');
  }
  try {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email,
        password
      })
    });

    const data = await response.json();
    
    if (!data.success) {
      throw new Error(`Authentication failed: ${data.message}`);
    }
    
    console.log('✅ Admin authentication successful');
    return data.token;
  } catch (error) {
    throw new Error(`Failed to authenticate: ${error.message}`);
  }
}