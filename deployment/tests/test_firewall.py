import importlib.util
import unittest
from pathlib import Path
from unittest.mock import Mock

spec = importlib.util.spec_from_file_location(
    "firewall", Path(__file__).parents[1] / "configure_firewall.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def listener(port, process="sshd"):
    return f'LISTEN 0 4096 0.0.0.0:{port} 0.0.0.0:* users:(("{process}",pid=1,fd=3))\n'


class FirewallTests(unittest.TestCase):
    def test_fresh_server_keeps_port_22(self):
        self.assertEqual(module.ssh_ports("port 22\n", listener(22), ""), {22})

    def test_running_port_wins_over_unapplied_config(self):
        self.assertEqual(
            module.ssh_ports("port 24700\n", listener(22), "1.2.3.4 5000 5.6.7.8 22"),
            {22},
        )

    def test_preserves_all_ssh_listeners(self):
        self.assertEqual(
            module.ssh_ports("port 22\n", listener(22) + listener(24700), ""),
            {22, 24700},
        )

    def test_accepts_socket_activation_and_ipv6(self):
        rows = 'LISTEN 0 4096 [::]:22 [::]:* users:(("systemd",pid=1,fd=3))\n'
        self.assertEqual(module.ssh_ports("port 22\n", rows, ""), {22})

    def test_does_not_treat_another_service_as_ssh(self):
        self.assertEqual(
            module.ssh_ports(
                "port 24700\n", listener(24700, "nginx") + listener(22), ""
            ),
            {22},
        )

    def test_unknown_or_disconnected_ssh_fails_closed(self):
        for config, rows, connection in [
            ("port 22\n", "", ""),
            ("port 22\n", listener(80, "nginx"), ""),
            ("port 24700\n", listener(24700), "a 123 b 22"),
            ("port 22\n", listener(22), "malformed"),
        ]:
            with (
                self.subTest(connection=connection),
                self.assertRaises(module.FirewallError),
            ):
                module.ssh_ports(config, rows, connection)

    def test_ssh_allow_rules_are_applied_before_enable(self):
        runner = Mock()
        module.apply_firewall({22, 24700}, runner=runner)
        commands = [call.args[0] for call in runner.call_args_list]
        self.assertEqual(
            commands,
            [
                ["ufw", "allow", "22/tcp"],
                ["ufw", "allow", "24700/tcp"],
                ["ufw", "allow", "80/tcp"],
                ["ufw", "allow", "443/tcp"],
                ["ufw", "--force", "enable"],
            ],
        )
        self.assertTrue(all(call.kwargs["check"] for call in runner.call_args_list))

    def test_failed_allow_rule_never_enables_firewall(self):
        runner = Mock(side_effect=RuntimeError("allow failed"))
        with self.assertRaises(RuntimeError):
            module.apply_firewall({22}, runner=runner)
        self.assertEqual(len(runner.call_args_list), 1)

    def test_empty_or_invalid_ports_never_change_firewall(self):
        for ports in [set(), {0}, {65536}, {"22; id"}]:
            runner = Mock()
            with self.subTest(ports=ports), self.assertRaises(module.FirewallError):
                module.apply_firewall(ports, runner=runner)
            runner.assert_not_called()


if __name__ == "__main__":
    unittest.main()
