import { decode, JwtPayload, sign, verify } from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { describeSecret } from './secret-diagnostics';

/** Non-secret facts about a JWT (algorithm, issuer, audience) for diagnosing signature failures. */
function describeToken(token: string): { alg?: string; iss?: string; aud?: unknown } {
  const decoded = decode(token, { complete: true });
  if (!decoded || typeof decoded.payload === 'string') return {};
  return { alg: decoded.header.alg, iss: decoded.payload.iss, aud: decoded.payload.aud };
}

/**
 * JWT helper methods
 */
export class JwtHelpers {
  /**
   * This api decodes and verify JWT Token by app secret
   *
   * @param token Encoded JWT Token string
   */
  static verifyToken(token: string) {
    try {
      return verify(token, process.env.CLIENT_SECRET || '', {}) as JwtPayload;
    } catch (e) {
      console.error(
        'Error verifying token:',
        e instanceof Error ? e.message : 'unknown error',
        'CLIENT_SECRET shape:',
        JSON.stringify(describeSecret(process.env.CLIENT_SECRET)),
        'token header/issuer:',
        JSON.stringify(describeToken(token)),
      );
      return;
    }
  }

  /**
   * This api returns new JWT Token that contains same data as ikas created.
   *
   * @param merchantId Id of the merchant's store
   * @param authorizedAppId Id of the app which is unique per store and per installation
   */
  static createToken(merchantId: string, authorizedAppId: string) {
    return sign({}, process.env.CLIENT_SECRET || '', {
      expiresIn: '4h', // 4 Hours
      algorithm: 'HS256',
      subject: merchantId,
      issuer: process.env.NEXT_PUBLIC_DEPLOY_URL || '',
      audience: authorizedAppId,
      jwtid: uuidv4(),
    });
  }
}
