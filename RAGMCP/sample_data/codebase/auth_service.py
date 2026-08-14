"""
Authentication & Authorization Module for Distributed Microservices.
Handles JWT token generation, password hashing, and role-based access control (RBAC).
"""
import time
import hmac
import hashlib
import json
from typing import Dict, Any, Optional

SECRET_KEY = "super-secret-developer-key"
TOKEN_EXPIRATION_SECONDS = 3600

class AuthController:
    """
    Manages user sessions, JWT creation, and role validation.
    """
    def __init__(self, secret: str = SECRET_KEY):
        self.secret = secret
        self.user_db = {
            "admin": {"password_hash": "e10adc3949ba59abbe56e057f20f883e", "role": "admin"},
            "developer": {"password_hash": "c33367701511b4f6020ec61ded352059", "role": "developer"}
        }

    def generate_token(self, username: str, role: str) -> str:
        """Generates a signed auth payload token."""
        header = {"alg": "HS256", "typ": "JWT"}
        payload = {
            "sub": username,
            "role": role,
            "exp": int(time.time()) + TOKEN_EXPIRATION_SECONDS
        }
        
        encoded_header = json.dumps(header).encode().hex()
        encoded_payload = json.dumps(payload).encode().hex()
        
        signature_input = f"{encoded_header}.{encoded_payload}".encode()
        signature = hmac.new(self.secret.encode(), signature_input, hashlib.sha256).hexdigest()
        
        return f"{encoded_header}.{encoded_payload}.{signature}"

    def verify_token(self, token: str) -> Optional[Dict[str, Any]]:
        """Verifies JWT signature and checks expiration."""
        try:
            parts = token.split(".")
            if len(parts) != 3:
                return None
                
            encoded_header, encoded_payload, signature = parts
            signature_input = f"{encoded_header}.{encoded_payload}".encode()
            expected_sig = hmac.new(self.secret.encode(), signature_input, hashlib.sha256).hexdigest()
            
            if not hmac.compare_digest(signature, expected_sig):
                return None  # Invalid signature
                
            payload_bytes = bytes.fromhex(encoded_payload)
            payload = json.loads(payload_bytes.decode())
            
            if payload.get("exp", 0) < time.time():
                return None  # Token expired
                
            return payload
        except Exception:
            return None
