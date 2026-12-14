# SPDX-License-Identifier: MIT
"""Independent test peer: pyspnego, never loaded by the runtime SDK."""
import base64
import json
import sys
import spnego
from spnego._ntlm import NTLMProxy
from spnego._ntlm_raw.messages import Challenge, NegotiateFlags, Version

# pyspnego 0.12.0's acceptor copies NEGOTIATE_VERSION but emits no Version
# structure. Supply that informational structure with its own message encoder;
# keep its authentication, MIC, signing and encryption implementations intact.
original_negotiate = NTLMProxy._step_accept_negotiate


def negotiate_with_version(self, token):
    output = original_negotiate(self, token)
    challenge = self._temp_challenge
    if challenge.flags & NegotiateFlags.version and challenge.version is None:
        challenge = Challenge(challenge.flags, challenge.server_challenge,
                              challenge.target_name, challenge.target_info,
                              version=Version(10, 0, 19041))
        self._temp_challenge = challenge
        output = challenge.pack()
    return output


NTLMProxy._step_accept_negotiate = negotiate_with_version

context = spnego.server(protocol="negotiate", options=spnego.NegotiateOptions.use_negotiate)
for line in sys.stdin:
    try:
        request = json.loads(line)
        data = base64.b64decode(request.get("data", ""), validate=True)
        operation = request["operation"]
        if operation == "step":
            output = context.step(data)
            response = {"complete": context.complete, "data": base64.b64encode(output or b"").decode()}
        elif operation == "wrap":
            output = context.wrap(data, encrypt=True)
            response = {"encrypted": output.encrypted, "data": base64.b64encode(output.data).decode()}
        elif operation == "unwrap":
            output = context.unwrap(data)
            response = {"encrypted": output.encrypted, "data": base64.b64encode(output.data).decode()}
        else:
            raise ValueError("Invalid operation")
        print(json.dumps(response), flush=True)
    except Exception as error:
        # Synthetic credentials only. Report types/codes, never exception text,
        # tokens or credential values, even when the reference rejects input.
        print(json.dumps({"error": "REFERENCE_REJECTED",
                          "errorType": type(error).__name__,
                          "errorCode": getattr(error, "error_code", None)}), flush=True)
