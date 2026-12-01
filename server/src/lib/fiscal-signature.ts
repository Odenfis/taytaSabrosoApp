import { X509Certificate, createPrivateKey, type KeyObject } from 'node:crypto';
import { SignedXml } from 'xml-crypto';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
/** Firma XMLDSig enveloped de comprobantes UBL. Se verifica localmente; no sustituye XSD ni la CDR de SUNAT. */
export type FiscalSignatureAlgorithm='rsa-sha256'|'rsa-sha1';
const ALGORITHMS:Record<FiscalSignatureAlgorithm,{signature:string;digest:string;c14n:string}>={
  // Predeterminado del POS desde el ensayo beta.
  'rsa-sha256':{signature:'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',digest:'http://www.w3.org/2001/04/xmlenc#sha256',c14n:'http://www.w3.org/2001/10/xml-exc-c14n#'},
  // Respaldo: misma combinación que los comprobantes aceptados del sistema anterior (Greenter).
  'rsa-sha1':{signature:'http://www.w3.org/2000/09/xmldsig#rsa-sha1',digest:'http://www.w3.org/2000/09/xmldsig#sha1',c14n:'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'},
};
export function signFiscalXml(xml:string, privateKey:string|KeyObject, certificatePem:string, now=new Date(), algorithm:FiscalSignatureAlgorithm='rsa-sha256'):string {
  const algo=ALGORITHMS[algorithm];
  if(!algo)throw new Error('Algoritmo de firma no admitido.');
  const certificate=new X509Certificate(certificatePem);
  if (now.getTime()<Date.parse(certificate.validFrom)||now.getTime()>Date.parse(certificate.validTo)) throw new Error('Certificado fuera de vigencia.');
  const key=typeof privateKey==='string'?createPrivateKey(privateKey):privateKey;
  if (key.type!=='private'||key.asymmetricKeyType!=='rsa'||!certificate.checkPrivateKey(key)) throw new Error('La clave y el certificado no coinciden o no son RSA.');
  if (xml.includes('<!DOCTYPE')||xml.includes('<!ENTITY')) throw new Error('XML no permitido.');
  const signature=new SignedXml({privateKey:key,publicCert:certificatePem,signatureAlgorithm:algo.signature,canonicalizationAlgorithm:algo.c14n});
  signature.addReference({xpath:"/*[local-name()='Invoice' or local-name()='CreditNote' or local-name()='DebitNote']",transforms:['http://www.w3.org/2000/09/xmldsig#enveloped-signature',algo.c14n],digestAlgorithm:algo.digest,isEmptyUri:true});
  signature.computeSignature(xml,{prefix:'ds',location:{reference:"//*[local-name()='ExtensionContent']",action:'append'},attrs:{Id:'SignatureSP'}});
  const signed=signature.getSignedXml();
  const parsed=new DOMParser().parseFromString(signed,'text/xml');
  const nodes=parsed.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#','Signature');
  if(nodes.length!==1)throw new Error('Firma XML inválida.');
  const verifier=new SignedXml({publicCert:certificatePem,getCertFromKeyInfo:()=>null});
  verifier.loadSignature(new XMLSerializer().serializeToString(nodes[0]));
  if(!verifier.checkSignature(signed))throw new Error('No se pudo verificar la firma generada.');
  return signed;
}
/** Laboratorio de pruebas: mismo firmador con certificados ficticios. */
export const signFiscalTestXml=signFiscalXml;
