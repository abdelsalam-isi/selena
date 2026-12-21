"""Sentinel stand-ins (Hermes side, candidate).

``vault.py`` is a de-linked copy of the W23 vault stand-in (plain ``cp``,
different inode, same md5). The finance service imports ``Vault`` from
here and stores Plaid access tokens in it at link time; agent code
only ever sees surrogates.
"""
